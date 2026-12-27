/**
 * Closes a WebSocket cleanly without triggering Chrome's
 * "WebSocket is closed before the connection is established." error
 * when React StrictMode or tab switching cleans up during CONNECTING state.
 */
export function safeCloseWebSocket(socket) {
  if (!socket) return;
  socket.onmessage = null;
  socket.onclose = null;
  socket.onerror = null;

  if (socket.readyState === WebSocket.OPEN) {
    socket.onopen = null;
    try {
      socket.close(1000, 'cleanup');
    } catch {
      // Ignore close errors
    }
    return;
  }

  if (socket.readyState === WebSocket.CONNECTING) {
    socket.onopen = () => {
      try {
        socket.close(1000, 'cleanup');
      } catch {
        // Ignore close errors
      }
    };
  }
}
