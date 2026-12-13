import { spawn } from 'node:child_process';
import path from 'node:path';

export function describe(event) {
  if (!event) return ['流量提醒测试', '桌面通知已送达。'];
  if (event.kind === 'budget') return ['今日代理用量达到预算', '今日记录已达到 ' + event.budgetMB + ' MB，请查看用量分析。'];
  const title = event.kind === 'watch' ? '直播应用正在使用代理' : '代理流量达到提醒阈值';
  const detail = event.seconds + ' 秒平均 ' + Math.round(event.rate / 1024) + ' KB/s，' +
    (event.app ? event.app.slice(0,80) + ' 占 ' + event.share + '%。' : '请查看提醒记录。');
  return [title, detail.replace(/[\r\n\t]/g, ' ')];
}

export class Notifier {
  constructor(root, tray) {
    this.root = root;
    this.tray = tray;
    this.error = '';
  }

  send(event, { desktop, sound }, simultaneous) {
    if (event?.muted || (!desktop && !sound)) return;
    const [title, message] = describe(event);
    const detail = simultaneous?.kind === 'budget'
      ? message + ' 今日代理用量也已达到 ' + simultaneous.budgetMB + ' MB 预算。'
      : message;
    this.error = '';
    if (this.tray) {
      process.stdout.write(['alert',Number(desktop),Number(sound),title,detail].join('\t') + '\n');
      return;
    }
    if (this.helper) return;
    this.helper = spawn('powershell.exe', ['-NoProfile','-STA','-NonInteractive','-ExecutionPolicy','Bypass',
      '-File',path.join(this.root,'notify.ps1'),'-AlertTitle',title,'-Detail',detail,
      '-Desktop',desktop ? '1' : '0','-Sound',sound ? '1' : '0'], { windowsHide: true, stdio:'ignore' });
    this.helper.on('error', () => { this.error = '无法启动 Windows 提醒程序。'; });
    this.helper.on('close', code => {
      if (code !== 0) this.error = '桌面通知发送失败，请检查 Windows 桌面会话。';
      this.helper = null;
    });
  }
}
