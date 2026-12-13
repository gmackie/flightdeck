/* Linux process observations. A sent signal is never treated as observed cleanup. */
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

export async function linuxProcesses({ processGroup, uid } = {}) {
  const entries = (await readdir("/proc")).filter((entry) => /^\d+$/.test(entry));
  if (entries.length > 32_768) throw new Error("Process observation exceeds its bound");
  const results = [];
  for (const entry of entries) {
    try {
      const stat = await readFile(`/proc/${entry}/stat`, "utf8");
      const fields = stat
        .slice(stat.lastIndexOf(")") + 2)
        .trim()
        .split(/\s+/);
      if (fields[0] === "Z" || fields[0] === "X") continue;
      if (uid !== undefined) {
        const status = await readFile(`/proc/${entry}/status`, "utf8");
        const observed = /^Uid:\s+(\d+)/m.exec(status);
        if (!observed || Number(observed[1]) !== uid) continue;
      } else if (Number(fields[2]) !== processGroup) continue;
      results.push({ pid: Number(entry), processGroup: Number(fields[2]), startTicks: fields[19] });
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
    }
  }
  return results;
}

export async function stopProcesses({ processGroup, uid, graceMs = 400, killWaitMs = 1500 }) {
  if (!processGroup && uid === undefined) return true;
  const signal = async (name) => {
    const rows = await linuxProcesses({ processGroup, uid });
    for (const row of rows) {
      // The production UID is reserved for this instance's one invocation. The supervisor uses another UID.
      if (row.pid === process.pid) throw new Error("Refusing to signal the supervisor");
      try {
        process.kill(row.pid, name);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    return rows.length;
  };
  if ((await signal("SIGTERM")) === 0) return true;
  const graceEnd = Date.now() + graceMs;
  while (Date.now() < graceEnd) {
    if ((await linuxProcesses({ processGroup, uid })).length === 0) return true;
    await sleep(20);
  }
  const killEnd = Date.now() + killWaitMs;
  do {
    if ((await signal("SIGKILL")) === 0) return true;
    await sleep(20);
  } while (Date.now() < killEnd);
  return (await linuxProcesses({ processGroup, uid })).length === 0;
}
