// Wraps React Native's built-in global WebSocket as a w3cwebsocket-compatible class for GramJS
class RNW3CWebSocket {
  constructor(url, protocols) {
    this._ws = protocols ? new globalThis.WebSocket(url, protocols) : new globalThis.WebSocket(url);
    this._ws.binaryType = 'arraybuffer';
    this._ws.onopen = (ev) => {
      if (this.onopen) this.onopen(ev);
    };
    this._ws.onerror = (ev) => {
      if (this.onerror) this.onerror(ev);
    };
    this._ws.onclose = (ev) => {
      if (this.onclose) this.onclose(ev);
    };
    this._ws.onmessage = (ev) => {
      if (this.onmessage) this.onmessage(ev);
    };
  }
  send(data) {
    this._ws.send(data);
  }
  close(code, reason) {
    this._ws.close(code, reason);
  }
}

module.exports = {
  w3cwebsocket: RNW3CWebSocket,
};
