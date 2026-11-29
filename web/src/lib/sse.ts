/** Incremental parser for text/event-stream: feed chunks, get whole events. Comments (heartbeats) are dropped. */
export function sseParser(onEvent: (event: string, data: string) => void): (chunk: string) => void {
  let buf = "";
  let event = "";
  let data: string[] = [];
  return (chunk) => {
    buf += chunk;
    for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line === "") {
        if (event || data.length) onEvent(event || "message", data.join("\n"));
        event = "";
        data = [];
      } else if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
  };
}
