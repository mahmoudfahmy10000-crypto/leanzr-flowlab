/**
 * Whether the app believes it can reach the server.
 *
 * `navigator.onLine` is a hint: it reports the device's network, not the server. A phone on a
 * factory Wi-Fi with no route out, or a desktop reporting offline while the API answers, must not
 * block a save. Only a request that actually failed at the network layer turns this off, and any
 * answer from the server turns it back on.
 */
export type ConnectionSignal =
  | 'hint_online'
  | 'hint_offline'
  | 'request_answered'
  | 'request_failed';

export function nextOnlineState(current: boolean, signal: ConnectionSignal): boolean {
  switch (signal) {
    case 'request_answered':
    case 'hint_online':
      return true;
    case 'request_failed':
      return false;
    case 'hint_offline':
    default:
      // A hint alone never blocks work: the next request decides.
      return current;
  }
}

/**
 * What one API call proves about the connection. An answer with an error code still proves the
 * server is reachable; only a failure with no answer (status 0, a thrown fetch error) means the
 * line is down.
 */
export function connectionSignalFor(problem: unknown): ConnectionSignal {
  const status = (problem as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status > 0 ? 'request_answered' : 'request_failed';
}
