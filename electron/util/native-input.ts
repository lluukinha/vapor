import { utilityProcess, UtilityProcess } from 'electron';
import path from 'node:path';
import { NativeInputState } from './native-input-types';

export class NativeInput {
  private child?: UtilityProcess;
  private active = false;
  private stopping = false;
  private retries = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  public state: NativeInputState = { available: false, active: false, controllers: [] };

  constructor(private readonly resources: string, private readonly packaged: boolean,
    private readonly changed: (state: NativeInputState) => void,
    private readonly fork: typeof utilityProcess.fork = utilityProcess.fork) {}

  start() {
    if (this.child || this.stopping) return;
    try {
      const child = this.child = this.fork(path.join(__dirname, 'native-input-process.js'), [], {
        serviceName: 'Native controller input',
        env: { ...process.env, VAPOR_NATIVE_RESOURCES: this.resources, VAPOR_PACKAGED: this.packaged ? '1' : '0' },
      });
      child.on('message', (state: NativeInputState) => {
        if (this.child !== child || this.stopping) return;
        this.state = state;
        this.changed(state);
      });
      child.once('spawn', () => child.postMessage({ type: 'active', active: this.active }));
      child.once('exit', code => {
        if (this.child !== child) return;
        this.child = undefined;
        this.state = { available: false, active: false, controllers: [], error: this.state.error || `Native input stopped (${code})` };
        if (!this.stopping) {
          this.changed(this.state);
          if (code !== 0 && this.retries++ < 3) this.retryTimer = setTimeout(() => this.start(), 1000);
        }
      });
    } catch (error) {
      this.state = { available: false, active: false, controllers: [], error: String(error) };
      this.changed(this.state);
    }
  }

  setActive(active: boolean) {
    this.active = active;
    this.child?.postMessage({ type: 'active', active });
  }

  async stop() {
    this.stopping = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const child = this.child;
    if (!child) return;
    await new Promise<void>(resolve => {
      const timeout = setTimeout(() => { child.kill(); resolve(); }, 1000);
      child.once('exit', () => { clearTimeout(timeout); resolve(); });
      child.postMessage({ type: 'stop' });
    });
  }
}
