const { Mutex } = require('async-mutex');

const mutex = new Mutex();
const closeError = new Error('WebSocket was closed');

// Map Telegram DC IPv4 prefixes/addresses to official *.web.telegram.org TLS hostnames
const DC_IP_TO_HOST = {
  '149.154.175.50': 'pluto.web.telegram.org',
  '149.154.175.51': 'pluto.web.telegram.org',
  '149.154.175.53': 'pluto.web.telegram.org',
  '149.154.175.54': 'pluto.web.telegram.org',
  '149.154.167.41': 'venus.web.telegram.org',
  '149.154.167.50': 'venus.web.telegram.org',
  '149.154.167.51': 'venus.web.telegram.org',
  '149.154.167.54': 'venus.web.telegram.org',
  '149.154.175.100': 'aurora.web.telegram.org',
  '149.154.167.91': 'vesta.web.telegram.org',
  '149.154.167.92': 'vesta.web.telegram.org',
  '91.108.56.100': 'flora.web.telegram.org',
  '91.108.56.130': 'flora.web.telegram.org',
  '91.108.56.165': 'flora.web.telegram.org',
};

function mapTelegramHost(ip) {
  if (!ip) return 'vesta.web.telegram.org';
  if (DC_IP_TO_HOST[ip]) return DC_IP_TO_HOST[ip];
  if (ip.startsWith('149.154.175.')) return 'pluto.web.telegram.org';
  if (ip.startsWith('149.154.167.')) return 'venus.web.telegram.org';
  if (ip.startsWith('91.108.56.')) return 'flora.web.telegram.org';
  return ip;
}

class PromisedWebSockets {
  constructor() {
    this.client = undefined;
    this.stream = Buffer.alloc(0);
    this.closed = true;
    this.canRead = Promise.resolve(false);
    this.resolveRead = null;
    this.website = '';
  }

  async readExactly(number) {
    let readData = Buffer.alloc(0);
    while (true) {
      const thisTime = await this.read(number);
      readData = Buffer.concat([readData, thisTime]);
      number = number - thisTime.length;
      if (!number) {
        return readData;
      }
    }
  }

  async read(number) {
    if (this.closed) {
      throw closeError;
    }
    await this.canRead;
    if (this.closed) {
      throw closeError;
    }
    const toReturn = this.stream.slice(0, number);
    this.stream = this.stream.slice(number);
    if (this.stream.length === 0) {
      this.canRead = new Promise((resolve) => {
        this.resolveRead = resolve;
      });
    }
    return toReturn;
  }

  async readAll() {
    if (this.closed || !(await this.canRead)) {
      throw closeError;
    }
    const toReturn = this.stream;
    this.stream = Buffer.alloc(0);
    this.canRead = new Promise((resolve) => {
      this.resolveRead = resolve;
    });
    return toReturn;
  }

  getWebSocketLink(ip, port, testServers) {
    const host = mapTelegramHost(ip);
    if (port === 443) {
      return `wss://${host}:${port}/apiws${testServers ? '_test' : ''}`;
    }
    return `ws://${host}:${port}/apiws${testServers ? '_test' : ''}`;
  }

  async connect(port, ip, testServers = false) {
    this.stream = Buffer.alloc(0);
    this.canRead = new Promise((resolve) => {
      this.resolveRead = resolve;
    });
    this.closed = false;
    this.website = this.getWebSocketLink(ip, port, testServers);
    const ws = new globalThis.WebSocket(this.website, 'binary');
    ws.binaryType = 'arraybuffer';
    this.client = ws;

    return new Promise((resolve, reject) => {
      ws.onopen = () => {
        this.receive();
        resolve(this);
      };
      ws.onerror = (ev) => {
        const msg = ev && ev.message ? ev.message : 'WebSocket connection failed';
        reject(new Error(msg));
      };
      ws.onclose = () => {
        if (this.resolveRead) {
          this.resolveRead(false);
        }
        this.closed = true;
      };
    });
  }

  write(data) {
    if (this.closed) {
      throw closeError;
    }
    if (this.client) {
      const payload =
        data instanceof Uint8Array
          ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
          : data;
      this.client.send(payload);
    }
  }

  async close() {
    if (this.client) {
      try {
        this.client.close();
      } catch {
        // ignore
      }
    }
    this.closed = true;
  }

  async receive() {
    if (!this.client) return;
    this.client.onmessage = async (message) => {
      const release = await mutex.acquire();
      try {
        let buf;
        if (message.data instanceof ArrayBuffer) {
          buf = Buffer.from(message.data);
        } else if (ArrayBuffer.isView(message.data)) {
          buf = Buffer.from(message.data.buffer, message.data.byteOffset, message.data.byteLength);
        } else if (typeof message.data === 'string') {
          buf = Buffer.from(message.data, 'binary');
        } else {
          buf = Buffer.alloc(0);
        }
        this.stream = Buffer.concat([this.stream, buf]);
        if (this.resolveRead) {
          this.resolveRead(true);
        }
      } finally {
        release();
      }
    };
  }

  toString() {
    return 'PromisedWebSocket';
  }
}

module.exports = { PromisedWebSockets };
