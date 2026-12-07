// SPDX-License-Identifier: MPL-2.0
package control

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

const eventRetention = 4096

func bounded(s string) string {
	if len(s) > 1024 {
		return s[:1024]
	}
	return s
}

func (c *Controller) eventLog() ([]Event, error) {
	b, err := readPrivate(filepath.Join(c.home, "events.jsonl"))
	if errors.Is(err, os.ErrNotExist) {
		return []Event{}, nil
	}
	if err != nil {
		return nil, err
	}
	scanner := bufio.NewScanner(bytes.NewReader(b))
	scanner.Buffer(make([]byte, 4096), 16<<10)
	var events []Event
	for scanner.Scan() {
		var e Event
		if err := json.Unmarshal(scanner.Bytes(), &e); err != nil {
			return nil, fault("event_log_invalid", "The event journal could not be read.")
		}
		if len(events) > 0 && e.Sequence != events[len(events)-1].Sequence+1 {
			return nil, fault("event_log_invalid", "The retained event sequence is not contiguous.")
		}
		events = append(events, e)
	}
	return events, scanner.Err()
}

func (c *Controller) emit(e Event) error {
	c.eventMu.Lock()
	defer c.eventMu.Unlock()
	events, err := c.eventLog()
	if err != nil {
		return wrap("event_persistence", err)
	}
	e.Sequence = 1
	if len(events) > 0 {
		e.Sequence = events[len(events)-1].Sequence + 1
	}
	e.Time = c.now()
	e.Message, e.Resource, e.Action = bounded(e.Message), bounded(e.Resource), bounded(e.Action)
	events = append(events, e)
	if len(events) > eventRetention {
		events = events[len(events)-eventRetention:]
	}
	var b bytes.Buffer
	encoder := json.NewEncoder(&b)
	for _, event := range events {
		if err := encoder.Encode(event); err != nil {
			return err
		}
	}
	// Atomic replacement means concurrent readers cannot see a partial JSON line.
	return atomicFile(filepath.Join(c.home, "events.jsonl"), b.Bytes())
}

func (c *Controller) Events(after uint64) ([]Event, error) {
	events, err := c.eventLog()
	if err != nil {
		return nil, wrap("event_read", err)
	}
	if after > 0 && len(events) > 0 && after < events[0].Sequence-1 {
		return nil, fault("cursor_expired", "Event cursor expired. Reload state and plans, then restart from cursor zero.")
	}
	result := make([]Event, 0)
	for _, e := range events {
		if e.Sequence > after {
			result = append(result, e)
		}
		if len(result) == 1000 {
			break
		}
	}
	return result, nil
}
