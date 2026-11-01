import { GamepadService, ControllerType } from './gamepad.service';
import { TestBed } from '@angular/core/testing';

describe('keyboard and gamepad input',()=>{
  let service:GamepadService;let listeners:Array<[any,string,any]>;let pads:any[];
  beforeEach(()=>{
    vi.stubGlobal('electronAPI',undefined);
    vi.useFakeTimers();pads=[];listeners=[];Object.defineProperty(navigator,'getGamepads',{configurable:true,value:vi.fn(()=>pads)});
    for(const target of [window,document]){const original=target.addEventListener.bind(target);vi.spyOn(target,'addEventListener').mockImplementation((name:any,callback:any,options:any)=>{listeners.push([target,name,callback]);original(name,callback,options);});}
    vi.spyOn(globalThis,'requestAnimationFrame').mockReturnValue(1);vi.spyOn(globalThis,'cancelAnimationFrame').mockImplementation(()=>{});
    service=TestBed.runInInjectionContext(()=>new GamepadService('browser'));
  });
  afterEach(()=>{for(const [target,name,callback]of listeners)target.removeEventListener(name,callback);service?.ngOnDestroy();delete (navigator as any).getGamepads;vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});
  function useDesktopProfile() {
    for (const [target,name,callback] of listeners) target.removeEventListener(name,callback);
    listeners.length=0;
    service.ngOnDestroy();
    vi.stubGlobal('electronAPI',{launchContext:{sessionMode:'desktop',isSteamOS:true,launchedBySteam:false,inputProfile:'steam-desktop'}});
    service=TestBed.runInInjectionContext(()=>new GamepadService('browser'));
  }
  function useNativeBridge() {
    service.ngOnDestroy();
    let receive!:(state:any)=>void;
    const unsubscribe=vi.fn();
    let resolveInitial!:(state:any)=>void;
    const initial=new Promise<any>(resolve=>resolveInitial=resolve);
    vi.stubGlobal('electronAPI',{
      setTextInputActive:vi.fn(),
      onNativeInputState:(callback:any)=>{receive=callback;return unsubscribe;},
      getNativeInputState:()=>initial,
    });
    service=TestBed.runInInjectionContext(()=>new GamepadService('browser'));
    const send=(button?:number)=>receive({available:true,active:true,controllers:[{
      id:42,name:'Steam Controller',vendor:0x28de,product:0x1304,
      buttons:Array.from({length:17},(_,i)=>Number(i===button)),axes:[0,0,0,0],
    }]});
    send();
    return {receive,send,unsubscribe,resolveInitial};
  }
  it('releases native input and gates native and browser actions while typing on the OSK',async()=>{
    const bridge=useNativeBridge();
    const actions=vi.fn();service.buttonPressed$.subscribe(actions);
    const input=document.createElement('input'),button=document.createElement('button');
    document.body.append(input,button);
    try {
      input.focus();
      expect(window.electronAPI.setTextInputActive).toHaveBeenLastCalledWith(true);
      bridge.send(1);bridge.send(9);bridge.send(3);
      pads=[{index:0,id:'Steam',buttons:[{pressed:true}],axes:[1,1]}];
      bridge.receive({available:true,active:false,controllers:[]});
      (service as any)._pollGamepad();
      expect(actions).not.toHaveBeenCalled();
      button.focus();await Promise.resolve();
      expect(window.electronAPI.setTextInputActive).toHaveBeenLastCalledWith(false);
      (service as any)._pollGamepad();
      expect(actions).not.toHaveBeenCalled();
      bridge.send(9); // Held from the OSK: do not replay on reacquisition.
      expect(actions).not.toHaveBeenCalled();
      bridge.send();bridge.send(9);
      expect(actions.mock.calls).toEqual([['start']]);
    } finally {input.remove();button.remove();}
  });
  it('identifies native Steam input without a browser gamepad and keeps B, Start and Y independent',()=>{
    const bridge=useNativeBridge();const actions=vi.fn();service.buttonPressed$.subscribe(actions);
    bridge.send(1);bridge.send();vi.advanceTimersByTime(201);bridge.send(9);
    bridge.send();vi.advanceTimersByTime(201);bridge.send(3);
    expect(actions.mock.calls).toEqual([['cancel'],['start'],['tertiary']]);
    expect(service.hasGamepad$.value).toBe(true);
    expect(service.controllerType$.value).toBe(ControllerType.Steam);
  });
  it('uses Sony hardware identity for DualSense prompts even when SDL names it PS5 Controller',()=>{
    const bridge=useNativeBridge();
    bridge.receive({available:true,active:true,controllers:[{
      id:42,name:'PS5 Controller',vendor:0x054c,product:0x0ce6,
      buttons:Array(17).fill(0),axes:[0,0,0,0],
    }]});
    expect(service.controllerType$.value).toBe(ControllerType.PlayStation);
  });
  it('cancels Steam keyboard emulation that precedes the native Start packet',()=>{
    vi.useFakeTimers();const bridge=useNativeBridge();bridge.send();
    const actions=vi.fn();service.buttonPressed$.subscribe(actions);
    const escape=new KeyboardEvent('keydown',{code:'Escape',cancelable:true});
    document.dispatchEvent(escape);expect(escape.defaultPrevented).toBe(true);
    vi.advanceTimersByTime(16);bridge.send(9);vi.advanceTimersByTime(100);
    expect(actions.mock.calls).toEqual([['start']]);
  });
  it('uses native snapshots once and restores browser input if the native backend fails',()=>{
    const bridge=useNativeBridge();
    pads=[{id:'Xbox',index:0,buttons:[{pressed:true}],axes:[0,0]}];
    const actions=vi.fn();service.buttonPressed$.subscribe(actions);
    bridge.send(3);(service as any)._pollGamepad();
    expect(actions.mock.calls).toEqual([['tertiary']]);
    bridge.receive({available:false,active:false,controllers:[],error:'driver stopped'});
    vi.advanceTimersByTime(201);(service as any)._pollGamepad();
    expect(actions.mock.calls).toEqual([['tertiary'],['confirm']]);
    expect(service.controllerType$.value).toBe(ControllerType.Xbox);
  });
  it('does not overwrite live native input with a stale initial IPC response',async()=>{
    const bridge=useNativeBridge();bridge.send();
    bridge.resolveInitial({available:false,active:false,controllers:[]});await Promise.resolve();
    expect(service.hasGamepad$.value).toBe(true);
    service.ngOnDestroy();expect(bridge.unsubscribe).toHaveBeenCalledTimes(1);
  });
  it('does not replay a held native button after returning focus to the app',()=>{
    const bridge=useNativeBridge();const actions=vi.fn();service.buttonPressed$.subscribe(actions);
    bridge.receive({available:true,active:false,controllers:[]});
    bridge.send(0);expect(actions).not.toHaveBeenCalled();
    bridge.send();bridge.send(0);expect(actions).toHaveBeenCalledWith('confirm');
  });
  it('uses Steam desktop A/Enter to confirm and Y/Space to search, independently of bumpers',()=>{
    useDesktopProfile();
    const actions=vi.fn();service.buttonPressed$.subscribe(actions);
    for (const code of ['Enter','Space','ControlLeft','AltLeft','Tab','F10','Escape']) {
      const event=new KeyboardEvent('keydown',{code,cancelable:true});
      document.dispatchEvent(event);expect(event.defaultPrevented).toBe(true);
    }
    expect(actions.mock.calls).toEqual([['confirm'],['tertiary'],['l1'],['r1'],['select'],['start'],['cancel']]);
    expect(service.keyboardBindings.tertiary.label).toBe('SPACE');
    expect(service.keyboardBindings.start.label).toBe('F10');
    expect(service.hasGamepad$.value).toBe(false);
  });
  it.each([
    ['Space','confirm',0],['Escape','cancel',1],['ShiftLeft','secondary',2],
    ['ControlLeft','tertiary',3],['ControlRight','tertiary',3],
    ['Enter','start',9],['NumpadEnter','start',9],
    ['ShiftRight','select',8],['AltLeft','select',8],['AltRight','select',8],
    ['ArrowDown','down',13],['ArrowUp','up',12],['ArrowLeft','left',14],['ArrowRight','right',15],
    ['BracketLeft','l1',4],['BracketRight','r1',5],['KeyQ','l2',6],['KeyE','r2',7],
  ])('makes %s perform %s like gamepad button %s', (code,action,button)=>{
    const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);
    const event=new KeyboardEvent('keydown',{code:code as string,cancelable:true});
    document.dispatchEvent(event);expect(event.defaultPrevented).toBe(true);
    expect(actionSpy.mock.calls).toEqual([[action]]);
    vi.advanceTimersByTime(201);
    const gp={id:'Generic Gamepad',index:0,buttons:Array.from({length:16},(_,i)=>({pressed:i===button})),axes:[0,0]};
    pads=[gp];(service as any)._pollGamepad();
    expect(actionSpy.mock.calls).toEqual([[action],[action]]);
  });
  it.each([
    ['Escape','cancel'],['Enter','start'],[' ','confirm'],['[','l1'],[']','r1'],['q','l2'],['E','r2'],
  ])('supports emulated key %s without a physical code', (key,action)=>{
    const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);
    document.dispatchEvent(new KeyboardEvent('keydown',{key,code:'Unidentified',cancelable:true}));
    expect(actionSpy.mock.calls).toEqual([[action]]);
    expect(service.hasGamepad$.value).toBe(false);
    expect(service.controllerType$.value).toBe(ControllerType.Keyboard);
  });
  it.each(['keyboard','steam-desktop'])('leaves text fields, editable content and select controls to native input (%s)',profile=>{
    if (profile==='steam-desktop') useDesktopProfile();
    const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);
    const targets:HTMLElement[]=[document.createElement('input'),document.createElement('textarea'),document.createElement('select')];
    const editor=document.createElement('div');editor.setAttribute('contenteditable','true');
    const child=document.createElement('span');editor.append(child);targets.push(editor);
    try {
      document.body.append(...targets);
      for (const target of [...targets,child]) {
        for (const code of ['Space','Enter','KeyQ','KeyE','BracketLeft','ArrowLeft','ControlLeft','Tab','F10']) {
          const event=new KeyboardEvent('keydown',{code,bubbles:true,cancelable:true});
          target.dispatchEvent(event);expect(event.defaultPrevented).toBe(false);
        }
      }
      expect(actionSpy).not.toHaveBeenCalled();
    } finally { targets.forEach(target=>target.remove()); }
  });
  it('does not turn IME commits, keyboard shortcuts or handled events into navigation',()=>{
    const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);
    for (const init of [
      {code:'Enter',isComposing:true}, {code:'KeyQ',ctrlKey:true},
      {code:'KeyE',metaKey:true}, {code:'ArrowLeft',altKey:true},
    ]) {
      const event=new KeyboardEvent('keydown',{...init,cancelable:true});
      document.dispatchEvent(event);expect(event.defaultPrevented).toBe(false);
    }
    const handled=new KeyboardEvent('keydown',{code:'Space',cancelable:true});
    handled.preventDefault();document.dispatchEvent(handled);
    expect(actionSpy).not.toHaveBeenCalled();
  });
  it('debounces repeated actions but allows another action immediately',()=>{
    const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);service.setButtonPressed('down');service.setButtonPressed('down');service.setButtonPressed('up');expect(actionSpy.mock.calls).toEqual([['down'],['up']]);vi.advanceTimersByTime(151);service.setButtonPressed('down');expect(actionSpy).toHaveBeenCalledTimes(3);
  });
  it('detects controller type, fires a held button once, and suppresses duplicate Steam keyboard input',()=>{
    const gp={id:'Valve Steam Controller',index:0,buttons:Array.from({length:16},()=>({pressed:false})),axes:[0,0]};pads=[gp];const event=new Event('gamepadconnected');Object.defineProperty(event,'gamepad',{value:gp});window.dispatchEvent(event);
    expect(service.controllerType$.value).toBe(ControllerType.Steam);const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);gp.buttons[0].pressed=true;(service as any)._pollGamepad();vi.advanceTimersByTime(180);(service as any)._pollGamepad();document.dispatchEvent(new KeyboardEvent('keydown',{code:'Space'}));expect(actionSpy).toHaveBeenCalledTimes(1);
  });
  it('consumes duplicate Enter rather than allowing a focused Back button to activate',()=>{
    const actions=vi.fn();service.buttonPressed$.subscribe(actions);
    (service as any)._lastGamepadButtonTime=Date.now();
    const back=document.createElement('button');document.body.append(back);
    try {
      back.focus();
      const event=new KeyboardEvent('keydown',{code:'Enter',bubbles:true,cancelable:true});
      back.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(actions).not.toHaveBeenCalled();
    } finally {back.remove();}
  });
  it('uses a dead zone for analog input and stops polling after disconnection',()=>{
    const gp={id:'Xbox',index:0,buttons:[],axes:[0.2,0.2]};pads=[gp];const connected=new Event('gamepadconnected');Object.defineProperty(connected,'gamepad',{value:gp});window.dispatchEvent(connected);const actionSpy=vi.fn();service.buttonPressed$.subscribe(actionSpy);(service as any)._pollGamepad();expect(actionSpy).not.toHaveBeenCalled();gp.axes[1]=0.8;(service as any)._pollGamepad();expect(actionSpy).toHaveBeenCalledWith('down');
    pads=[];const disconnected=new Event('gamepaddisconnected');Object.defineProperty(disconnected,'gamepad',{value:gp});window.dispatchEvent(disconnected);expect(service.hasGamepad$.value).toBe(false);expect(cancelAnimationFrame).toHaveBeenCalled();
  });
});
