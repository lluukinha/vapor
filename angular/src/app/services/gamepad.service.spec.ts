import { GamepadService, ControllerType } from './gamepad.service';
import { TestBed } from '@angular/core/testing';

describe('keyboard and gamepad input',()=>{
  let service:GamepadService;let listeners:Array<[any,string,any]>;let pads:any[];
  beforeEach(()=>{
    vi.useFakeTimers();pads=[];listeners=[];Object.defineProperty(navigator,'getGamepads',{configurable:true,value:vi.fn(()=>pads)});
    for(const target of [window,document]){const original=target.addEventListener.bind(target);vi.spyOn(target,'addEventListener').mockImplementation((name:any,callback:any,options:any)=>{listeners.push([target,name,callback]);original(name,callback,options);});}
    vi.spyOn(globalThis,'requestAnimationFrame').mockReturnValue(1);vi.spyOn(globalThis,'cancelAnimationFrame').mockImplementation(()=>{});
    service=TestBed.runInInjectionContext(()=>new GamepadService('browser'));
  });
  afterEach(()=>{for(const [target,name,callback]of listeners)target.removeEventListener(name,callback);(service as any)?._stopPolling();delete (navigator as any).getGamepads;vi.restoreAllMocks();vi.useRealTimers();});
  it.each([['Space','confirm'],['Enter','start'],['Escape','cancel'],['ShiftLeft','secondary'],['ArrowDown','down'],['ArrowUp','up'],['ArrowLeft','left'],['ArrowRight','right']])('maps %s to %s', (code,action)=>{
    const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);document.dispatchEvent(new KeyboardEvent('keydown',{code,cancelable:true}));expect(actionSpy).toHaveBeenCalledWith(action);
  });
  it('debounces repeated actions but allows another action immediately',()=>{
    const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);service.setButtonPressed('down');service.setButtonPressed('down');service.setButtonPressed('up');expect(actionSpy.mock.calls).toEqual([['down'],['up']]);vi.advanceTimersByTime(151);service.setButtonPressed('down');expect(actionSpy).toHaveBeenCalledTimes(3);
  });
  it('detects controller type, fires a held button once, and suppresses duplicate Steam keyboard input',()=>{
    const gp={id:'Valve Steam Controller',index:0,buttons:Array.from({length:16},()=>({pressed:false})),axes:[0,0]};pads=[gp];const event=new Event('gamepadconnected');Object.defineProperty(event,'gamepad',{value:gp});window.dispatchEvent(event);
    expect(service.controllerType$.value).toBe(ControllerType.Steam);const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);gp.buttons[0].pressed=true;(service as any)._pollGamepad();vi.advanceTimersByTime(180);(service as any)._pollGamepad();document.dispatchEvent(new KeyboardEvent('keydown',{code:'Space'}));expect(actionSpy).toHaveBeenCalledTimes(1);
  });
  it('uses a dead zone for analog input and stops polling after disconnection',()=>{
    const gp={id:'Xbox',index:0,buttons:[],axes:[0.2,0.2]};pads=[gp];const connected=new Event('gamepadconnected');Object.defineProperty(connected,'gamepad',{value:gp});window.dispatchEvent(connected);const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);(service as any)._pollGamepad();expect(actionSpy).not.toHaveBeenCalled();gp.axes[1]=0.8;(service as any)._pollGamepad();expect(actionSpy).toHaveBeenCalledWith('down');
    pads=[];const disconnected=new Event('gamepaddisconnected');Object.defineProperty(disconnected,'gamepad',{value:gp});window.dispatchEvent(disconnected);expect(service.hasGamepad$.value).toBe(false);expect(cancelAnimationFrame).toHaveBeenCalled();
  });
});
