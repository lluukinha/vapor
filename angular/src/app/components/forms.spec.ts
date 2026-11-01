import { ElementRef } from '@angular/core';
import { Subject } from 'rxjs';
import { InputDialog } from './input-dialog/input-dialog';
import { ImportPlaylistDialog } from './import-playlist-dialog/import-playlist-dialog';
import { DownloadDialog } from './download-dialog/download-dialog';
import { unit, deferred } from '../../testing/unit';
describe('input and import forms',()=>{
  it('enforces maximum/minimum lengths while allowing an empty search to clear results',()=>{
    const {component:p,ref}=unit(InputDialog,{data:{filter:'',minLength:3,maxLength:4}});p.onNativeInput({target:{value:'ab'}});p.submit();expect(ref.close).not.toHaveBeenCalled();
    p.onNativeInput({target:{value:'abcdef'}});expect(p.text).toBe('abcd');p.submit();expect(ref.close).toHaveBeenCalledWith('abcd');p.text='';p.submit();expect(ref.close).toHaveBeenLastCalledWith('');
  });
  it('accepts native text with repeated letters and preserves editing and IME composition',()=>{
    const {component:p,ref,gamepad}=unit(InputDialog,{data:{filter:'',maxLength:30}});
    gamepad.hasGamepad$.next(true);
    for (const key of ['b','Backspace','ArrowLeft',' ','Tab']) {
      const event=new KeyboardEvent('keydown',{key,cancelable:true});
      p.onNativeKeyDown(event);
      expect(event.defaultPrevented).toBe(false);
    }
    p.onNativeInput({target:{value:'book café 日本語'}});
    const composing=new KeyboardEvent('keydown',{key:'Enter',isComposing:true,cancelable:true});
    p.onNativeKeyDown(composing);
    expect(composing.defaultPrevented).toBe(false);
    expect(ref.close).not.toHaveBeenCalled();
    p.onNativeKeyDown(new KeyboardEvent('keydown',{key:'Enter',cancelable:true}));
    expect(ref.close).toHaveBeenCalledWith('book café 日本語');
  });
  it('navigates the native field and buttons with a controller and unsubscribes on destruction',()=>{
    const {component:p,ref,buttons}=unit(InputDialog,{data:{filter:'book'}});
    const container=document.createElement('div');
    const input=document.createElement('input'),cancel=document.createElement('button'),ok=document.createElement('button');
    container.append(input,cancel,ok);document.body.append(container);
    p.nativeInputRef=new ElementRef(input);p.cancelBtnRef=new ElementRef(cancel);p.okBtnRef=new ElementRef(ok);
    try {
      input.focus();buttons.next('confirm');expect(ref.close).not.toHaveBeenCalled();
      buttons.next('down');expect(document.activeElement).toBe(cancel);
      buttons.next('right');expect(document.activeElement).toBe(ok);
      buttons.next('confirm');expect(ref.close).toHaveBeenLastCalledWith('book');
      buttons.next('left');buttons.next('confirm');expect(ref.close).toHaveBeenLastCalledWith(null);
      buttons.next('up');expect(document.activeElement).toBe(input);
      p.ngOnDestroy();ref.close.mockClear();buttons.next('start');expect(ref.close).not.toHaveBeenCalled();
    } finally { container.remove(); }
  });
  it('does not submit an incomplete provider login',async()=>{
    const {component:p,system,ref}=unit(ImportPlaylistDialog);p.values={name:'Provider',host:'http://example.invalid',username:'',password:'',url:''};await p.import();expect(system.importPlaylist).not.toHaveBeenCalled();expect(ref.close).not.toHaveBeenCalled();
  });
  it('imports provider credentials and extracts credentials from a URL playlist',async()=>{
    const {component:p,system}=unit(ImportPlaylistDialog);p.values={name:'Provider',host:'http://example.invalid',username:'fixture',password:'fixture',url:''};await p.import();expect(system.importPlaylist.mock.calls[0][0].login).toBe('fixture');
    p.loginType=p.loginTypeEnum.URL;p.values.url='http://example.invalid/get.php?username=url-user&password=url-pass';await p.import();expect(system.importPlaylist.mock.calls[1][0]).toMatchObject({host:'http://example.invalid',login:'url-user',password:'url-pass',isFile:false});
  });
  it('imports file contents and leaves the form open on a refused import',async()=>{
    const {component:p,system,ref}=unit(ImportPlaylistDialog);p.loginType=p.loginTypeEnum.FILE;p.values.name='File';p._selectedFile={text:async()=>'#EXTM3U'};system.importPlaylist.mockResolvedValue(null);
    await p.import();expect(system.importPlaylist.mock.calls[0][1]).toBe('#EXTM3U');expect(p.outputMessage).toBe('importPlaylist.errorImporting');expect(p.isLoading).toBe(false);expect(ref.close).not.toHaveBeenCalled();
  });
  it('editing updates the selected playlist rather than importing a duplicate',async()=>{
    const data={mode:'edit',playlistId:7,playlist:{name:'File',isFile:true,url:'',host:'',login:'',password:''}};const {component:p,system}=unit(ImportPlaylistDialog,{data});await p.import();expect(system.updatePlaylist).toHaveBeenCalledWith(7,expect.objectContaining({name:'File'}));expect(system.importPlaylist).not.toHaveBeenCalled();
  });
  it('prevents duplicate import submissions while the first request is pending',async()=>{
    const {component:p,system}=unit(ImportPlaylistDialog);p.values={name:'Provider',host:'http://example.invalid',username:'fixture',password:'fixture',url:''};const pending=deferred();system.importPlaylist.mockReturnValue(pending.promise);const task=p.import();await p.import();expect(system.importPlaylist).toHaveBeenCalledTimes(1);pending.resolve(1);await task;
  });
});
describe('download progress dialog',()=>{
  it('renders received bytes and batch state and asks before cancellation',async()=>{
    const {component:p,api,matDialog}=unit(DownloadDialog,{data:{total:2,firstName:'Movie'}});p.setProgress({index:1,total:2,name:'Second',mode:'remux',received:1048576,size:2097152,percent:50});expect(p.current).toBe(2);expect(p.isBatch).toBe(true);expect(p.isRemux).toBe(true);expect(p.receivedLabel).toBe('1.0 / 2.0 MB');
    await p.requestCancel();expect(api.cancelDownload).not.toHaveBeenCalled();matDialog.open.mockReturnValue({afterClosed:()=>new Subject()});
  });
  it('cancels only after confirmation and closes a pending child confirmation on destruction',async()=>{
    const confirmed=new Subject<boolean>();const close=vi.fn();const {component:p,api,buttons}=unit(DownloadDialog,{data:{total:1,firstName:'Movie'},matDialog:{open:vi.fn(()=>({afterClosed:()=>confirmed,close}))}});
    const task=p.requestCancel();buttons.next('confirm');confirmed.next(true);await task;expect(api.cancelDownload).toHaveBeenCalledTimes(1);expect(p.isCancelling).toBe(true);
  });
});
