// SPDX-License-Identifier: MPL-2.0
package control

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"syscall"

	"github.com/opentofu/opentofu/flightdeck/core"
)

const maxArtifact = 64 << 20

var artifactID = regexp.MustCompile(`^[a-f0-9]{64}$`)

func owned(info os.FileInfo) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Uid == uint32(os.Geteuid())
}

func randomID() (string, error) {
	var b [32]byte
	if _, err := io.ReadFull(rand.Reader, b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

func digest(b []byte) string {
	d := sha256.Sum256(b)
	return hex.EncodeToString(d[:])
}

func privateDir(path string) error {
	if err := os.MkdirAll(path, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.IsDir() || !owned(info) || info.Mode()&os.ModeSymlink != 0 || info.Mode().Perm()&0077 != 0 {
		return fault("unsafe_home", "Engine directories must be real owner-only directories (0700).")
	}
	return nil
}

// Durable atomic replacement; caller must hold the local authority lock.
func atomicFile(path string, contents []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".pending-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(0600); err == nil {
		_, err = f.Write(contents)
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = os.Rename(f.Name(), path); err != nil {
		return err
	}
	d, err := os.Open(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

func readPrivate(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || !owned(info) || info.Mode().Perm()&0077 != 0 || info.Size() > maxArtifact {
		return nil, fault("unsafe_artifact", "Artifact must be a bounded owner-only regular file.")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxArtifact+1))
	if len(b) > maxArtifact {
		return nil, fault("artifact_limit", "Artifact exceeds the local size limit.")
	}
	return b, err
}

func (c *Controller) lock() (*os.File, error) {
	path := filepath.Join(c.home, "authority.lock")
	if info, err := os.Lstat(path); err == nil && (!info.Mode().IsRegular() || !owned(info) || info.Mode().Perm()&0077 != 0) {
		return nil, fault("unsafe_lock", "Authority lock must be an owner-only regular file.")
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, wrap("lock_unavailable", err)
	}
	if err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		return nil, fault("authority_busy", "Another operation holds this engine home's authority lock. Retry after it finishes.")
	}
	return f, nil
}
func unlock(f *os.File) { _ = syscall.Flock(int(f.Fd()), syscall.LOCK_UN); _ = f.Close() }

func (c *Controller) seal(path string, value any) error {
	b, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if len(b) > maxArtifact-64 {
		return fault("artifact_limit", "Artifact exceeds the local size limit.")
	}
	block, err := aes.NewCipher(c.key)
	if err != nil {
		return err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err = io.ReadFull(rand.Reader, nonce); err != nil {
		return err
	}
	rel, err := filepath.Rel(c.home, path)
	if err != nil {
		return err
	}
	// Artifact-name AAD prevents substitution of a valid ciphertext at another path.
	sealed := append([]byte("FDK1"), nonce...)
	sealed = aead.Seal(sealed, nonce, b, []byte(rel))
	return atomicFile(path, sealed)
}

func (c *Controller) open(path string, value any) error {
	b, err := readPrivate(path)
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(c.key)
	if err != nil {
		return err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}
	if len(b) < 4+aead.NonceSize()+aead.Overhead() || string(b[:4]) != "FDK1" {
		return fault("artifact_invalid", "Protected artifact is invalid.")
	}
	rel, err := filepath.Rel(c.home, path)
	if err != nil {
		return err
	}
	plain, err := aead.Open(nil, b[4:4+aead.NonceSize()], b[4+aead.NonceSize():], []byte(rel))
	if err != nil {
		return fault("artifact_integrity", "Protected artifact failed authentication.")
	}
	if err = json.Unmarshal(plain, value); err != nil {
		return fault("artifact_invalid", "Protected artifact could not be decoded.")
	}
	return nil
}

func (c *Controller) planPath(id string) (string, error) {
	if !artifactID.MatchString(id) {
		return "", fault("invalid_plan_id", "Plan ID must be a full 64-character lowercase hexadecimal ID.")
	}
	return filepath.Join(c.home, "plans", id+".sealed"), nil
}

func (c *Controller) readPlan(id string) (planRecord, error) {
	p, err := c.planPath(id)
	if err != nil {
		return planRecord{}, err
	}
	var r planRecord
	if err = c.open(p, &r); errors.Is(err, os.ErrNotExist) {
		return r, fault("plan_not_found", "Plan was not found in this engine home.")
	}
	if err != nil {
		return r, wrap("plan_integrity", err)
	}
	if r.ID != id || digest(r.Bytes) != r.PlanSHA256 {
		return r, fault("plan_integrity", "Saved plan bytes do not match their immutable identity.")
	}
	return r, nil
}

func (c *Controller) writePlan(r planRecord) error {
	p, err := c.planPath(r.ID)
	if err != nil {
		return err
	}
	return c.seal(p, r)
}

func (c *Controller) head() (StateHead, []byte, error) {
	var h StateHead
	if err := c.open(filepath.Join(c.home, "state", "head.sealed"), &h); err != nil {
		return h, nil, wrap("state_head_invalid", err)
	}
	if !artifactID.MatchString(h.SHA256) {
		return h, nil, fault("state_integrity", "State head contains an invalid digest.")
	}
	var b []byte
	if err := c.open(filepath.Join(c.home, "state", h.SHA256+".sealed"), &b); err != nil {
		return h, nil, wrap("state_snapshot_invalid", err)
	}
	if digest(b) != h.SHA256 {
		return h, nil, fault("state_integrity", "State snapshot does not match its committed digest.")
	}
	meta, err := core.InspectState(b)
	if err != nil || meta.Lineage != h.Lineage || meta.Serial != h.Serial {
		return h, nil, fault("state_integrity", "Decoded state identity does not match its authoritative head.")
	}
	return h, b, nil
}

func sameHead(a, b StateHead) bool { return a == b }

func (c *Controller) commitState(expected StateHead, b []byte, lineage string, serial uint64) (StateHead, error) {
	current, _, err := c.head()
	if err != nil {
		return StateHead{}, err
	}
	meta, err := core.InspectState(b)
	if err != nil || meta.Lineage != lineage || meta.Serial != serial {
		return StateHead{}, fault("state_identity", "Decoded state does not match the proposed lineage and serial.")
	}
	if !sameHead(expected, current) {
		return StateHead{}, fault("state_conflict", "State changed; a new plan and clearance are required.")
	}
	if lineage != current.Lineage || serial < current.Serial {
		return StateHead{}, fault("state_lineage", "State lineage or serial would move backwards; recovery is required.")
	}
	next := StateHead{SHA256: digest(b), Lineage: lineage, Serial: serial, Generation: current.Generation + 1}
	snapshot := filepath.Join(c.home, "state", next.SHA256+".sealed")
	if _, err := os.Lstat(snapshot); errors.Is(err, os.ErrNotExist) {
		if err = c.seal(snapshot, b); err != nil {
			return StateHead{}, wrap("state_persistence", err)
		}
	} else if err != nil {
		return StateHead{}, wrap("state_persistence", err)
	}
	// Read back immutable bytes before committing the authoritative head.
	var verified []byte
	if err := c.open(snapshot, &verified); err != nil || digest(verified) != next.SHA256 {
		return StateHead{}, fault("state_readback", "State readback failed; the previous head remains authoritative.")
	}
	if err := c.seal(filepath.Join(c.home, "state", "head.sealed"), next); err != nil {
		return StateHead{}, wrap("state_head_commit", err)
	}
	return next, nil
}

func (c *Controller) removeMarker() error {
	if err := os.Remove(filepath.Join(c.home, "inflight.sealed")); err != nil {
		return err
	}
	d, err := os.Open(c.home)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}
