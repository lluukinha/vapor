import { DownloadService } from './download.service';
import { RecordingService } from './recording.service';
import { unit, channel, deferred } from '../../testing/unit';
describe('download service batches and reporting', () => {
  function setup(result: any = { completed:['Movie.mp4'], failed:[], skipped:[], cancelled:false }) {
    const unsubscribe=vi.fn(); let progress!: (p:any)=>void;
    const h=unit(DownloadService,{api:{downloadVod:vi.fn().mockResolvedValue(result),onDownloadProgress:vi.fn((cb:any)=>{progress=cb;return unsubscribe;})}});
    return {...h,service:h.component,unsubscribe,sendProgress:(p:any)=>progress(p)};
  }
  it('orders whole-show downloads by season and episode without changing input', async () => {
    const {service,api}=setup(); const show={name:'Show',seasons:[{season:2,episodes:[channel({season:2,episode:2,show:'Show'}),channel({season:2,episode:1,show:'Show'})]},{season:1,episodes:[channel({season:1,episode:1,show:'Show'})]}]};
    await service.downloadShow(show); const items=api.downloadVod.mock.calls[0][0]; expect(items.map((i:any)=>[i.meta.season,i.meta.episode])).toEqual([[1,1],[2,1],[2,2]]);expect(items.every((i:any)=>i.folder==='Show')).toBe(true);expect(show.seasons[0].season).toBe(2);
  });
  it('sends progress into the dialog and always removes the IPC listener', async () => {
    const {service,api,sendProgress,ref,unsubscribe}=setup(); const pending=deferred(); api.downloadVod.mockReturnValue(pending.promise); const task=service.downloadMovie(channel());sendProgress({percent:42});
    expect(ref.componentInstance.setProgress).toHaveBeenCalledWith({percent:42});pending.resolve({completed:[],failed:[],skipped:[],cancelled:true});await task;expect(unsubscribe).toHaveBeenCalledTimes(1);expect(ref.close).toHaveBeenCalledTimes(1);
  });
  it('reports IPC failure and can start another download afterward', async () => {
    const {service,api,dialog,unsubscribe}=setup();api.downloadVod.mockRejectedValueOnce(new Error('offline'));await service.downloadMovie(channel()); expect(dialog.openMessage).toHaveBeenCalledWith('downloads.failedAll');expect(unsubscribe).toHaveBeenCalledTimes(1);
    await service.downloadMovie(channel());expect(api.downloadVod).toHaveBeenCalledTimes(2);
  });
  it('refuses concurrent batches', async () => {
    const {service,api,dialog}=setup();const pending=deferred();api.downloadVod.mockReturnValue(pending.promise);const task=service.downloadMovie(channel());await service.downloadMovie(channel());
    expect(api.downloadVod).toHaveBeenCalledTimes(1);expect(dialog.openMessage).toHaveBeenCalledWith('downloads.busy');pending.resolve({completed:[],failed:[],skipped:[],cancelled:true});await task;
  });
  it.each([{completed:[],failed:[],skipped:['Movie'],cancelled:false},{completed:['Movie'],failed:['Second'],skipped:[],cancelled:false},{completed:['Movie'],failed:[],skipped:[],cancelled:true}])('reports skipped, partial and cancelled batches (%s)',async result=>{
    const {service,dialog}=setup(result);await service.downloadMovie(channel());expect(dialog.openMessageWithAction).toHaveBeenCalled();
  });
  it('closes existing dialogs before routing to the downloaded files', async()=>{
    const {service,dialog,matDialog,router}=setup();dialog.openMessageWithAction.mockResolvedValue(true);await service.downloadMovie(channel());expect(matDialog.closeAll).toHaveBeenCalledTimes(1);expect(router.navigateByUrl).toHaveBeenCalledWith('/downloads');
  });
  it('rejects local sources and empty seasons', async()=>{
    const {service,api,dialog}=setup();await service.downloadMovie(channel({url:'/local/movie.mp4'}));expect(api.downloadVod).not.toHaveBeenCalled();await service.downloadSeason({season:1,episodes:[]});expect(dialog.openMessage).toHaveBeenCalledWith('downloads.noEpisodes');
  });
});
describe('recording service state and user feedback',()=>{
  function setup(){let notify!:(s:any)=>void;const h=unit(RecordingService,{api:{startRecording:vi.fn().mockResolvedValue({ok:true}),stopRecording:vi.fn().mockResolvedValue({ok:true,fileName:'Recording.mp4'}),onRecordingState:vi.fn((cb:any)=>{notify=cb;return()=>{};})}});return {...h,service:h.component,notify:(s:any)=>notify(s)};}
  it('restores state and updates the badge from IPC events',async()=>{
    const {service,notify}=setup();await Promise.resolve();notify({recording:true,channelName:'Live',startedAt:Date.now()});expect(service.isRecording$.value).toBe(true);expect(service.channelName).toBe('Live');
    notify({recording:false,reason:'streamEnded'});expect(service.isRecording$.value).toBe(false);
  });
  it('starts once, rejects unsupported channels, and saves before navigating to Downloads',async()=>{
    const {service,api,dialog,router,matDialog}=setup();await Promise.resolve();await service.start(channel({url:'/local'}));expect(api.startRecording).not.toHaveBeenCalled();
    await service.start(channel());await service.start(channel());expect(api.startRecording).toHaveBeenCalledTimes(1);dialog.openMessageWithAction.mockResolvedValue(true);await service.stop();
    expect(api.stopRecording).toHaveBeenCalledTimes(1);expect(router.navigateByUrl).toHaveBeenCalledWith('/downloads');expect(matDialog.closeAll).toHaveBeenCalledTimes(1);
  });
  it('explains low disk and save failures and clears the badge',async()=>{
    const {service,api,dialog}=setup();await Promise.resolve();api.startRecording.mockResolvedValue({ok:false,error:'lowDisk'});await service.start(channel());expect(dialog.openMessage).toHaveBeenCalledWith('recordings.lowDisk');expect(service.isRecording$.value).toBe(false);
    api.startRecording.mockResolvedValue({ok:true});await service.start(channel());api.stopRecording.mockResolvedValue({ok:false});await service.stop();expect(dialog.openMessage).toHaveBeenCalledWith('recordings.saveFailed');expect(service.isRecording$.value).toBe(false);
  });
  it('silent stops save without opening a dialog',async()=>{
    const {service,api,dialog}=setup();await Promise.resolve();await service.start(channel());await service.stop(true);expect(api.stopRecording).toHaveBeenCalledTimes(1);expect(dialog.openMessageWithAction).not.toHaveBeenCalled();
  });
});
