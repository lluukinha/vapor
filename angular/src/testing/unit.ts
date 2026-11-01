import { ChangeDetectorRef, NgZone } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslocoService } from '@jsverse/transloco';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { SystemService } from '../app/services/system.service';
import { GamepadService } from '../app/services/gamepad.service';
import { DialogService } from '../app/services/dialog.service';
import { DownloadService } from '../app/services/download.service';
import { RecordingService } from '../app/services/recording.service';

const instances: any[] = [];
afterEach(() => {
  // Destroy while IPC mocks and timers still exist, just as the application does.
  for (const instance of instances.splice(0).reverse()) instance.ngOnDestroy?.();
  TestBed.resetTestingModule();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});
export const channel = (extra: any = {}) => ({ id: 1, name: 'Fixture', url: 'https://example.invalid/movie.mp4', type: 'vod', duration: 120, currentTime: 0, isBlocked: false, isHidden: false, isFavourite: false, ...extra });
export function deferred<T = any>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
export function unit<T>(ctor: any, options: any = {}) {
  const buttons = new Subject<any>();
  const gamepad = { hasGamepad$: new BehaviorSubject(false), buttonPressed$: buttons, setButtonPressed: vi.fn((action: any) => buttons.next(action)) };
  const system: any = {
    defaultPlaylistId$: new BehaviorSubject(1), playlists$: new BehaviorSubject([]), settings$: new BehaviorSubject({ name: 'Fixture', pin: '1234', language: 'en' }),
    systemName$: new BehaviorSubject('Fixture'), catalogueChanged$: new BehaviorSubject(0), bgVideoPaused$: new BehaviorSubject(false),
    backgroundFile$: new BehaviorSubject(null), isLoaded$: new BehaviorSubject(true), isStartupLoading$: new BehaviorSubject(false),
    NOT_FOUND_IMAGE_PATH: '/missing.png', updateSettings: vi.fn().mockResolvedValue(true), setDefaultPlaylist: vi.fn().mockResolvedValue(true),
    refreshPlaylist: vi.fn().mockResolvedValue({ success: true }), forceDownloadEpg: vi.fn().mockResolvedValue({ success: true }),
    deletePlaylist: vi.fn().mockResolvedValue(true), loadSettings: vi.fn(), importPlaylist: vi.fn().mockResolvedValue(1), updatePlaylist: vi.fn().mockResolvedValue(true), killCurrentPlayer: vi.fn(), ...options.system,
  };
  const dialog: any = Object.fromEntries(['openConfirm','openPin','openPinEntry','openInput','openMultiChoice','openMessage','openMessageWithAction','openVodInfo','openSeriesInfo','openEpgDay'].map(key => [key, vi.fn().mockResolvedValue(null)]));
  Object.assign(dialog, options.dialog);
  const api: any = Object.fromEntries(['powerSaveStart','powerSaveStop','killProcess','updateChannelDuration','updateChannelCurrentTime','clearSeriesProgress','clearAllProgress','hideChannel','hideCategory','blockChannel','blockCategory','favouriteChannel','saveDownloadProgress','openDownloadsFolder','openBackgroundsFolder','setBackground','removeBackground','updatePlaylist','saveSession','removeSession','cancelDownload'].map(key => [key, vi.fn().mockResolvedValue(true)]));
  for (const key of ['getCategories','getChannels','getResumeChannels','getShowEpisodes','listDownloads','listBackgrounds','getPlaylists']) api[key] = vi.fn().mockResolvedValue([]);
  Object.assign(api, { getChannelPage: vi.fn().mockResolvedValue({ items: [], hasMore: false }), getSeriesInfo: vi.fn().mockResolvedValue(null), getEpgPrograms: vi.fn().mockResolvedValue(null), getRecordingState: vi.fn().mockResolvedValue({ recording: false }), onRecordingState: vi.fn(() => vi.fn()), ...options.api });
  vi.stubGlobal('electronAPI', api);
  const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
  const ref = { close: vi.fn(), afterClosed: () => of(null), updatePosition: vi.fn(), componentInstance: { setProgress: vi.fn() } };
  const matDialog: any = { open: vi.fn(() => ref), closeAll: vi.fn(), ...options.matDialog };
  const recording: any = { isRecording$: new BehaviorSubject(false), start: vi.fn(), stop: vi.fn().mockResolvedValue(undefined), ...options.recording };
  const translate = { translate: (key: string) => key, getAvailableLangs: () => ['en', 'pt-BR'], getActiveLang: () => 'en', setActiveLang: vi.fn() };
  const downloads = { canDownload: () => true, downloadMovie: vi.fn(), downloadShow: vi.fn(), downloadEpisode: vi.fn(), downloadSeason: vi.fn() };
  TestBed.configureTestingModule({ providers: [
    { provide: ChangeDetectorRef, useValue: { detectChanges: vi.fn(), markForCheck: vi.fn() } },
    { provide: Router, useValue: router }, { provide: SystemService, useValue: system }, { provide: GamepadService, useValue: gamepad },
    { provide: DialogService, useValue: dialog }, { provide: TranslocoService, useValue: translate }, { provide: DownloadService, useValue: downloads },
    { provide: RecordingService, useValue: recording }, { provide: MatDialog, useValue: matDialog }, { provide: MatDialogRef, useValue: ref },
    { provide: MAT_DIALOG_DATA, useValue: options.data ?? null }, ...options.providers ?? [],
  ] });
  const component: any = TestBed.runInInjectionContext(() => new ctor(...(options.args ?? [ref, options.data ?? null])));
  instances.push(component);
  return { component, api, system, buttons, gamepad, dialog, router, ref, matDialog, recording, translate, downloads };
}
