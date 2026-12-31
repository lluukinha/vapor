import { VirtualGridComponent } from '../../components/virtual-grid/virtual-grid';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren, ViewChild } from '@angular/core';
import { BehaviorSubject, Subject, takeUntil, withLatestFrom } from 'rxjs';
import { CommonModule } from '@angular/common';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { IChannel, MediaTypeEnum } from '../../models/channel.model';
import { LocalFolder, LocalVideo } from '../../../types/electron';
import { GamepadService, UiAction } from '../../services/gamepad.service';
import { VodPlayerComponent } from '../../components/vod-player/vod-player';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';
import { ControllerActionComponent } from '../../components/controller-action/controller-action';
import { ActionBarComponent } from '../../components/action-bar/action-bar';
import { DurationFormatPipe } from '../../pipes/duration-format-pipe';

@Component({
  standalone: true,
  selector: 'app-downloads',
  imports: [VirtualGridComponent, CommonModule, VodPlayerComponent, TranslocoModule, ControllerActionComponent, ActionBarComponent, DurationFormatPipe],
  templateUrl: './downloads.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadsComponent implements OnInit, OnDestroy {
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChild('catalogueGrid') catalogueGrid?: VirtualGridComponent;
  @ViewChildren('videoItem') videoItems!: QueryList<ElementRef<HTMLElement>>;

  private readonly _router = inject(Router);
  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _system = inject(SystemService);
  private readonly _dialogService = inject(DialogService);
  private readonly _transloco = inject(TranslocoService);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);

  public Math = Math;
  public notFoundImage = this._system.NOT_FOUND_IMAGE_PATH;
  public systemName$ = this._system.systemName$;

  public folders: LocalFolder[] = [];
  public activeCategoryIndex = 0;
  public activeVideoIndex = 0;
  public activeSection: 'category' | 'videos' = 'category';
  public selectedFolderName: string | null = null;
  public isLoading = true;

  public isShowingPlayer$ = new BehaviorSubject<boolean>(false);
  public selectedChannel: IChannel | null = null;
  public currentPlayerTime = 0;

  private _playingVideo: LocalVideo | null = null;

  get videos(): LocalVideo[] {
    return this.folders[this.activeCategoryIndex]?.videos ?? [];
  }

  private get _t() {
    return (key: string, params?: Record<string, unknown>) =>
      this._transloco.translate(key, params) as string;
  }

  folderLabel(folder: LocalFolder): string {
    return folder.isRoot ? this._t('downloads.rootFolder') : folder.name;
  }

  /** Local posters cannot be read from an <img> directly, so they go through the proxy. */
  posterUrl(video: LocalVideo): string {
    if (!video.poster) return this.notFoundImage;
    return `${window.electronAPI.proxyBase}/local-image?path=${encodeURIComponent(video.poster)}`;
  }

  onPosterError(event: Event) {
    (event.target as HTMLImageElement).src = this.notFoundImage;
  }

  ngOnInit() {
    this._system.bgVideoPaused$.next(true);
    this.loadData();

    this._gamepad.buttonPressed$
      .pipe(
        withLatestFrom(this.isShowingPlayer$),
        takeUntil(this._destroy$)
      )
      .subscribe(([button, isShowingPlayer]) => {
        if (isShowingPlayer || !this._canInput$.value || button === null) return;

        switch (button) {
          case 'l1':
          case 'left':     this._handleLeft();    break;
          case 'r1':
          case 'right':    this._handleRight();   break;
          case 'down':     this._handleDown();    break;
          case 'up':       this._handleUp();      break;
          case 'confirm':  this._handleConfirm(); break;
          case 'cancel':   this._handleCancel();  break;
          case 'start':    this._handleStart();   break;
          case 'select':   this._showGlobalOptions(); break;
        }

        this._cdr.markForCheck();
      });
  }

  async loadData() {
    this.folders = await window.electronAPI.listDownloads();
    this.isLoading = false;

    if (!this.folders.length) {
      this.selectedFolderName = null;
      this.activeSection = 'category';
    } else {
      // A delete can empty the folder we were in, so clamp back into range.
      if (this.activeCategoryIndex > this.folders.length - 1) this.activeCategoryIndex = this.folders.length - 1;
      if (this.selectedFolderName !== null && !this.folders.some(folder => folder.name === this.selectedFolderName)) {
        this.selectedFolderName = this.folders[this.activeCategoryIndex].name;
      }
      const videos = this.videos;
      if (this.activeVideoIndex > videos.length - 1) this.activeVideoIndex = Math.max(videos.length - 1, 0);
      if (!videos.length) this.activeSection = 'category';
    }

    this._cdr.markForCheck();
  }

  // One file per row, so left always leaves the list and up/down step a single row.
  private _handleLeft() {
    if (this.activeSection !== 'videos') return;
    this.activeSection = 'category';
  }

  private _handleRight() {
    if (this.activeSection === 'category' && this.videos.length) this.activeSection = 'videos';
  }

  private _handleDown() {
    if (this.activeSection === 'category') {
      this._moveCategory(true);
      return;
    }
    if (this.activeVideoIndex < this.videos.length - 1) {
      this.activeVideoIndex++;
      this._scrollVideoIntoView();
    }
  }

  private _handleUp() {
    if (this.activeSection === 'category') {
      this._moveCategory(false);
      return;
    }
    if (this.activeVideoIndex > 0) {
      this.activeVideoIndex--;
      this._scrollVideoIntoView();
    }
  }

  private _handleConfirm() {
    if (this.activeSection === 'category') {
      const folder = this.folders[this.activeCategoryIndex];
      if (folder) this.selectFolder(this.activeCategoryIndex);
    } else {
      const video = this.videos[this.activeVideoIndex];
      if (video) this.playVideo(video);
    }
  }

  private _handleCancel() {
    if (this.activeSection === 'videos') this.activeSection = 'category';
    else this.goHome();
  }

  private _handleStart() {
    if (this.activeSection === 'category') {
      const folder = this.folders[this.activeCategoryIndex];
      if (folder) void this._showFolderOptions(folder);
    } else {
      const video = this.videos[this.activeVideoIndex];
      if (video) this._showVideoOptions(video);
    }
  }

  selectFolder(index: number) {
    this.activeCategoryIndex = index;
    this.selectedFolderName = this.folders[index]?.name ?? null;
    this.activeVideoIndex = 0;
    if (this.videos.length) this.activeSection = 'videos';
    this._scrollVideoIntoView();
    this._cdr.markForCheck();
  }

  private _moveCategory(isDown: boolean) {
    if (!this.folders.length) return;
    if (isDown) {
      this.activeCategoryIndex = this.activeCategoryIndex < this.folders.length - 1 ? this.activeCategoryIndex + 1 : 0;
    } else {
      this.activeCategoryIndex = this.activeCategoryIndex > 0 ? this.activeCategoryIndex - 1 : this.folders.length - 1;
    }
    // The grid follows the highlighted folder, so a stale index would point past its last video.
    this.activeVideoIndex = 0;
    this.categoryItems?.get(this.activeCategoryIndex)?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private _scrollVideoIntoView() {
    this.catalogueGrid?.scrollToItem(this.activeVideoIndex);
  }

  onCategoryHover(index: number) {
    if (this.activeSection !== 'category') return;
    this.activeCategoryIndex = index;
  }

  onVideoHover(index: number) {
    if (this.activeSection !== 'videos') return;
    this.activeVideoIndex = index;
  }

  /** Builds the synthetic channel the existing player expects. It has no database row. */
  private _toChannel(video: LocalVideo, duration: number, directPlay: boolean): IChannel {
    return {
      id: 0,
      name: video.name,
      logo: video.poster ? this.posterUrl(video) : undefined,
      category: video.folder,
      group: video.folder,
      url: video.filePath,
      type: MediaTypeEnum.VOD,
      show: video.show ?? undefined,
      season: video.season ?? undefined,
      episode: video.episode ?? undefined,
      duration,
      currentTime: video.currentTime,
      plot: video.plot ?? undefined,
      isHidden: false,
      isBlocked: false,
      isFavourite: false,
      directPlay,
    };
  }

  async playVideo(video: LocalVideo, index?: number) {
    if (index !== undefined) this.activeVideoIndex = index;

    this._canInput$.next(false);

    // Most downloads are codecs Chromium decodes itself, which skip FFmpeg and play straight from
    // disk. Read from the file's header without FFmpeg, and remembered in its sidecar after the
    // first time.
    const info = await window.electronAPI.getLocalMediaInfo(video.filePath)
      .catch(() => ({ directPlay: false, duration: 0 }));

    // A direct file reads its own duration once loaded. Anything else must have one before the
    // player asks for it — otherwise it would try to write it to a database row that does not
    // exist. FFmpeg is only the fallback for a header that could not be read (AVI), and those
    // files go through FFmpeg to play anyway.
    let duration = video.duration || info.duration;
    if (!duration && !info.directPlay) {
      try {
        duration = await window.electronAPI.probeLocalDuration(video.filePath, video.currentTime);
      } catch {
        duration = 0;
      }
    }
    video.duration = duration;

    let startTime = 0;
    if (video.currentTime > 0) {
      const choice = await this._dialogService.openMultiChoice(video.name, null, [
        { name: this._t('options.resumeFrom', { time: this._formatTime(video.currentTime) }), callback: () => {} },
        { name: this._t('options.startFromBeginning'), callback: () => {} },
      ]);
      if (choice === null) { this._canInput$.next(true); return; }
      startTime = choice === 0 ? video.currentTime : 0;
    }

    this._canInput$.next(true);
    this._playingVideo = video;
    this.selectedChannel = this._toChannel(video, duration, info.directPlay);
    this.currentPlayerTime = startTime;
    this.isShowingPlayer$.next(true);
    this._cdr.markForCheck();
  }

  async closePlayer(currentTime: number) {
    this.isShowingPlayer$.next(false);
    const video = this._playingVideo;
    this._playingVideo = null;

    if (video) {
      video.currentTime = Math.floor(currentTime);
      // Resume position lives in the sidecar — nothing about downloads touches the database.
      await window.electronAPI.saveDownloadProgress(video.filePath, currentTime, video.duration);
    }

    await this.loadData();
  }

  async performVideoRightClick(video: LocalVideo, index: number) {
    this.activeSection = 'videos';
    this.activeVideoIndex = index;
    await this._showVideoOptions(video);
  }

  async performFolderRightClick(index: number) {
    if (!this._canInput$.value || this.isShowingPlayer$.value) return;
    const folder = this.folders[index];
    if (!folder || folder.isRoot) return;
    this.activeSection = 'category';
    this.activeCategoryIndex = index;
    this.activeVideoIndex = 0;
    this._cdr.markForCheck();
    await this._showFolderOptions(folder);
  }

  private async _showFolderOptions(folder: LocalFolder) {
    if (folder.isRoot || !this._canInput$.value || this.isShowingPlayer$.value) return;
    this._canInput$.next(false);
    try {
      const result = await this._dialogService.openMultiChoice(this.folderLabel(folder), null, [
        { name: this._t('downloads.deleteFolder'), callback: () => {} },
      ]);
      if (result !== 0) return;
      const confirmed = await this._dialogService.openConfirm(this._t('downloads.deleteFolderConfirm', { name: folder.name }));
      if (!confirmed) return;
      if (!await window.electronAPI.deleteDownloadFolder(folder.name)) {
        await this._dialogService.openMessage(this._t('downloads.deleteFolderError'));
        return;
      }
      this.activeSection = 'category';
      this.activeVideoIndex = 0;
      await this.loadData();
    } catch {
      await this._dialogService.openMessage(this._t('downloads.deleteFolderError'));
    } finally {
      this._canInput$.next(true);
      this._cdr.markForCheck();
    }
  }

  private async _showVideoOptions(video: LocalVideo) {
    this._canInput$.next(false);
    const result = await this._dialogService.openMultiChoice(video.folder, null, [
      { name: this._t('common.delete'), callback: () => {} },
    ]);
    this._canInput$.next(true);

    if (result !== 0) return;
    await this._deleteVideo(video);
  }

  private async _deleteVideo(video: LocalVideo) {
    this._canInput$.next(false);
    const confirmed = await this._dialogService.openConfirm(this._t('downloads.deleteConfirm', { name: video.name }));
    this._canInput$.next(true);
    if (!confirmed) return;

    await window.electronAPI.deleteDownload(video.filePath);
    await this.loadData();
  }

  private async _showGlobalOptions() {
    this._canInput$.next(false);
    const result = await this._dialogService.openMultiChoice(this._t('home.downloads'), null, [
      { name: this._t('downloads.openFolder'), callback: () => {} },
    ]);
    this._canInput$.next(true);

    if (result === 0) await window.electronAPI.openDownloadsFolder();
  }

  private _formatTime(seconds: number): string {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  goHome() {
    this._router.navigateByUrl('home');
  }

  fakePress(action: UiAction) {
    this._gamepad.setButtonPressed(action);
  }

  ngOnDestroy() {
    this._system.bgVideoPaused$.next(false);
    this._destroy$.next();
    this._destroy$.complete();
  }
}
