import http from 'node:http';
import { discover, validPort } from './discovery.js';

export class ClashSource {
  constructor() {
    this.agent = new http.Agent({ keepAlive:true, maxSockets:1, maxFreeSockets:1 });
    this.reset();
  }

  reset() {
    this.agent.destroy();
    this.endpoint = null;
    this.auth = false;
    this.types = new Map();
    this.refreshAt = 0;
    this.mode = '';
    this.tun = null;
    this.info = null;
  }

  async get(path) {
    const { socketPath, host, port, token } = this.endpoint;
    const transport = socketPath ? { socketPath } : { host, port };
    const request = () => new Promise((resolve,reject) => {
      const headers = this.auth ? { Authorization:'Bearer ' + token } : {};
      const req = http.get({ ...transport, path, headers, agent:this.agent }, res => {
        const chunks = [];
        let size = 0;
        res.on('data', chunk => {
          size += chunk.length;
          if (size > 32 * 1024 * 1024) req.destroy(new Error('响应过大'));
          else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            if (res.statusCode === 401 || res.statusCode === 403) {
              throw Object.assign(new Error('需要控制接口密钥'), { code:'EAUTH' });
            }
            if (res.statusCode !== 200) throw new Error('接口返回 ' + res.statusCode);
            const body = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks,size);
            resolve(JSON.parse(body.toString('utf8')));
          } catch (error) { reject(error); }
        });
      });
      const timeout = setTimeout(() => req.destroy(new Error('读取超时')), this.info ? 2500 : 1500);
      req.on('close', () => clearTimeout(timeout));
      req.on('error', reject);
    });
    try { return await request(); }
    catch (error) {
      if (error.code !== 'EAUTH' || !token || this.auth || socketPath) throw error;
      this.auth = true;
      return request();
    }
  }

  async sample() {
    const now = Date.now();
    if (now >= this.refreshAt) {
      const { proxies } = await this.get('/proxies');
      if (!proxies || typeof proxies !== 'object' || Array.isArray(proxies) ||
          !Object.values(proxies).some(p => /^direct$/i.test(p?.type))) throw new Error('无效代理接口');
      this.types = new Map(Object.entries(proxies).map(([name,proxy]) =>
        [name, /^direct$/i.test(proxy?.type) ? 'Direct' : proxy?.type]));
      this.refreshAt = now + 30000;
      const config = await this.get('/configs').catch(() => null);
      this.mode = config?.mode || '';
      this.tun = config?.tun?.enable ?? null;
      const { port, label } = this.endpoint;
      // Never expose file paths, local credentials or raw controller responses.
      this.info = { label, port:port || 0, proxyPort:validPort(config?.['mixed-port']) ||
        validPort(config?.port) || validPort(config?.['socks-port']) };
    }
    const data = await this.get('/connections');
    if (!data || !Object.hasOwn(data,'connections') ||
        (data.connections !== null && !Array.isArray(data.connections))) throw new Error('连接数据格式异常');
    return data.connections || [];
  }

  async read(options = {}) {
    if (this.endpoint) return this.sample();
    let important;
    for (const endpoint of discover(options)) {
      this.endpoint = endpoint;
      try { return await this.sample(); }
      catch (error) {
        if (['EAUTH','EACCES','EPERM'].includes(error.code)) important = error;
        this.reset();
      }
    }
    throw important || new Error('等待本机代理');
  }
}
