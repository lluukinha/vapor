import { VirtualGridComponent } from '../../components/virtual-grid/virtual-grid';
import { PagedCatalogue } from '../../utils/paged-catalogue';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren, ViewChild } from '@angular/core';
import { BehaviorSubject, combineLatest, distinctUntilChanged, filter, firstValueFrom, from, map, Observable, of, ReplaySubject, shareReplay, skip, Subject, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { ChannelCategory, IChannel, MediaTypeEnum } from '../../models/channel.model';
import { buildCategoryDisplayItems, CategoryDisplayItem, stripGroupPrefix } from '../../utils/category-group';
import { CommonModule } from '@angular/common';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { GamepadService, UiAction } from '../../services/gamepad.service';
import { VodPlayerComponent } from '../../components/vod-player/vod-player';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';
import { DownloadService } from '../../services/download.service';
import { ControllerActionComponent } from "../../components/controller-action/controller-action";
import { ActionBarComponent } from "../../components/action-bar/action-bar";

@Component({
  standalone: true,
  selector: 'app-vod',
  imports: [VirtualGridComponent, CommonModule, VodPlayerComponent, TranslocoModule, ControllerActionComponent, ActionBarComponent],
  templateUrl: './vod.html',
  styleUrl: './vod.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VodComponent implements OnInit, OnDestroy {
  @ViewChild('catalogueGrid') catalogueGrid?: VirtualGridComponent;
  private readonly _catalogue = new PagedCatalogue();
  onCatalogueRange(index: number) { this._catalogue.ensureIndex(index + 50); }
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('channelItem') channelItems!: QueryList<ElementRef<HTMLElement>>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);
  private _system = inject(SystemService);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);
  private _downloads = inject(DownloadService);

  private _loadData$ = new ReplaySubject<void>(1);
  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);
  private readonly _filter$ = new BehaviorSubject<string>('');

  private _unlockedChannelIds = new Set<number>();
  private _unlockedCategoryNames = new Set<string>();
  private _latestCategories: ChannelCategory[] = [];
  private _latestChannels: IChannel[] = [];
  public displayItems: CategoryDisplayItem<ChannelCategory>[] = [];
  private _expandedGroups = new Set<string>();
  public stripGroupPrefix = stripGroupPrefix;

  public Math = Math;
  public systemConfig = {
    isShowingHiddenChannels: false,
    isSessionUnlockedAll: false,
  };

  public isShowingPlayer$ = new BehaviorSubject<boolean>(false);
  public currentPlayerTime = 0;

  public systemName$ = this._system.systemName$;
  public activeCategoryIndex: number = 0;
  public activeChannelIndex: number = 0;
  public activeSection: 'category' | 'channels' = 'category';
  public selectedChannel: IChannel | null = null;

  public filter$ = this._filter$
    .asObservable()
    .pipe(
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true })
    );
  public hasFilter$ = this.filter$.pipe(map(f => !!f.trim().length));

  public selectedCategory$ = new BehaviorSubject<string | null>(null);

  public readonly CONTINUE_WATCHING = 'Continue watching';

  public filteredCategories$: Observable<ChannelCategory[]> = combineLatest([this.filter$, this._loadData$])
    .pipe(
      withLatestFrom(this._system.defaultPlaylistId$),
      switchMap(([[f], defaultPlaylistId]) => from(Promise.all([
        window.electronAPI.getCategories(defaultPlaylistId, MediaTypeEnum.VOD, f) as unknown as Promise<any[]>,
        window.electronAPI.getResumeChannels(defaultPlaylistId, MediaTypeEnum.VOD) as unknown as Promise<IChannel[]>,
      ]))),
      map(([cats, resumeChannels]) => {
        const filtered = cats
          .filter((c: any) => !c.isFullyHidden || this.systemConfig.isShowingHiddenChannels)
          .map((c: any) => ({ ...c, isFullyLocked: !!c.isFullyLocked, isFullyHidden: !!c.isFullyHidden }))
          .sort((a: any, b: any) => a.isFullyLocked - b.isFullyLocked);
        if (resumeChannels.length > 0 && !this._filter$.value.trim()) {
          return [{ name: this.CONTINUE_WATCHING, quantity: resumeChannels.length }, ...filtered] as ChannelCategory[];
        }
        return filtered as ChannelCategory[];
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  public channels$ = combineLatest([this.filter$, this.selectedCategory$, this._loadData$])
    .pipe(
      distinctUntilChanged(),
      withLatestFrom(this._system.defaultPlaylistId$),
      filter(([_, defaultPlaylistId]) => !!defaultPlaylistId),
      switchMap(([[filter, category], defaultPlaylistId]) => {
        if (!category) return of([]);
        if (category === this.CONTINUE_WATCHING) {
          return window.electronAPI.getResumeChannels(defaultPlaylistId, MediaTypeEnum.VOD) as unknown as Observable<IChannel[]>;
        }
        return this._catalogue.open(defaultPlaylistId, MediaTypeEnum.VOD, category!, filter, this.systemConfig.isShowingHiddenChannels);
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  public visibleChannels$ = this.channels$
    .pipe(
      map(channels => channels
        .filter(c => !c.isHidden || this.systemConfig.isShowingHiddenChannels)
      ),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  public isCategoryLocked(cat: ChannelCategory): boolean {
    return !!cat.isFullyLocked
      && !this.systemConfig.isSessionUnlockedAll
      && !this._unlockedCategoryNames.has(cat.name);
  }

  public isCategoryUnlocked(cat: ChannelCategory): boolean {
    return !!cat.isFullyLocked && (this.systemConfig.isSessionUnlockedAll || this._unlockedCategoryNames.has(cat.name));
  }

  public isChannelLocked(channel: IChannel): boolean {
    return !!channel.isBlocked
      && !this.systemConfig.isSessionUnlockedAll
      && !this._unlockedChannelIds.has(channel.id)
      && !this._unlockedCategoryNames.has(channel.category);
  }

  public isChannelUnlocked(channel: IChannel): boolean {
    return !!channel.isBlocked && (this.systemConfig.isSessionUnlockedAll || this._unlockedChannelIds.has(channel.id));
  }

  private get _t() {
    return (k: string) => this._transloco.translate(k) as string;
  }

  // Session-only toggles — no DB changes
  private get _pageSelectOptions() {
    const t = this._t;
    return [
      {
        name: t('options.showAllInvisibleChannels'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this.systemConfig.isShowingHiddenChannels = true;
          this.loadData();
        }
      },
      {
        name: t('options.hideAllInvisibleChannels'),
        callback: (_channel: IChannel | null) => {
          this.systemConfig.isShowingHiddenChannels = false;
          this.loadData();
        }
      },
      {
        name: t('options.unlockAllLockedChannels'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this.systemConfig.isSessionUnlockedAll = true;
          this._cdr.markForCheck();
        }
      },
      {
        name: t('options.clearAllProgress'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.clearAllProgress(playlistId, MediaTypeEnum.VOD);
          this.loadData();
        }
      },
    ];
  }

  // Category-level DB operations
  private get _categoryStartOptions() {
    const t = this._t;
    return [
      {
        name: t('options.lockAll'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.VOD, categories[this.activeCategoryIndex].name, true);
          this.loadData();
        }
      },
      {
        name: t('options.unlockAll'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.VOD, categories[this.activeCategoryIndex].name, false);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllInvisible'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.VOD, categories[this.activeCategoryIndex].name, true);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllVisible'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.VOD, this.selectedCategory$.value!, false);
          this.loadData();
        }
      },
    ];
  }

  // Per-channel DB operations
  private get _channelStartOptions() {
    const t = this._t;
    return [
      {
        name: t('options.lock'),
        callback: (channel: IChannel | null) => { this._blockChannel(channel!, true); }
      },
      {
        name: t('options.unlock'),
        callback: async (channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this._blockChannel(channel!, false);
        }
      },
      {
        name: t('options.makeInvisible'),
        callback: (channel: IChannel | null) => { this._hideChannel(channel!, true); }
      },
      {
        name: t('options.makeVisible'),
        callback: async (channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this._hideChannel(channel!, false);
        }
      },
      {
        name: t('options.clearProgress'),
        callback: (channel: IChannel | null) => {
          if (!channel) return;
          channel.currentTime = 0;
          window.electronAPI.updateChannelCurrentTime(channel.id, 0);
          this._cdr.markForCheck();
        }
      },
      {
        name: t('options.download'),
        disabled: !this._downloads.canDownload(this._latestChannels[this.activeChannelIndex]),
        // showMultiChoiceDialog re-enables input before running this callback, so without the
        // gate the page keeps reacting to keys behind the blocking download modal — pressing
        // confirm there would start playing the movie under the overlay.
        callback: async (channel: IChannel | null) => {
          if (!channel) return;
          this._canInput$.next(false);
          await this._downloads.downloadMovie(channel);
          this._canInput$.next(true);
          this._cdr.markForCheck();
        }
      },
    ];
  }

  private async _requirePin(): Promise<boolean> {
    this._canInput$.next(false);
    const result = await this._dialogService.openPin();
    this._canInput$.next(true);
    return result;
  }

  private async _blockChannel(channel: IChannel, isBlocked: boolean) {
    await window.electronAPI.blockChannel(channel.id, isBlocked);
    this.loadData();
  }

  private async _hideChannel(channel: IChannel, isHidden: boolean) {
    await window.electronAPI.hideChannel(channel.id, isHidden);
    this.loadData();
  }

  private loadData() {
    this._loadData$.next();
  }

  private async _openSearch() {
    this._canInput$.next(false);
    const result = await this._dialogService.openInput(this._filter$.value, this._transloco.translate('common.search'));
    this._canInput$.next(true);
    if (typeof result === 'string') {
      await this.updateFilter(result);
    }
  }

  ngOnInit() {
    this._system.bgVideoPaused$.next(true);
    this.loadData();
    this._system.catalogueChanged$.pipe(skip(1), takeUntil(this._destroy$)).subscribe(() => this.loadData());

    this.filteredCategories$
      .pipe(takeUntil(this._destroy$))
      .subscribe(cats => {
        this._latestCategories = cats;
        this._rebuildDisplayItems();
        this._cdr.markForCheck();
      });

    this.visibleChannels$
      .pipe(takeUntil(this._destroy$))
      .subscribe(channels => this._latestChannels = channels);

    this._gamepad.buttonPressed$
      .pipe(
        withLatestFrom(this.isShowingPlayer$),
        filter(([_, isShowingPlayer]) => !isShowingPlayer),
        takeUntil(this._destroy$)
      )
      .subscribe(([button]) => {
        if (!this._canInput$.value || button === null) return;

        const channels = this._latestChannels;
        let changed = false;

        switch (button) {
          case 'tertiary': this._openSearch(); changed = true;                      break;
          case 'l1':
          case 'left':     changed = this._handleGamepadLeft(channels);             break;
          case 'r1':
          case 'right':    changed = this._handleGamepadRight(channels);            break;
          case 'down':     changed = this._handleGamepadDown(channels);             break;
          case 'up':       changed = this._handleGamepadUp(channels);               break;
          case 'confirm':  changed = this._handleGamepadConfirm(channels);          break;
          case 'cancel':   changed = this._handleGamepadCancel();                   break;
          case 'start':    changed = this._handleGamepadStart(channels);            break;
          case 'select':   this.showMultiChoiceDialog('global actions', null, true); changed = true; break;
        }

        if (changed) this._cdr.markForCheck();
      });
  }

  private _handleGamepadLeft(channels: IChannel[]): boolean {
    if (this.activeSection !== 'channels') return false;
    if (this.activeChannelIndex % 5 === 0) {
      this.activeSection = 'category';
    } else {
      this.activeChannelIndex--;
      this.scrollChannelIntoView();
    }
    return true;
  }

  private _handleGamepadRight(channels: IChannel[]): boolean {
    if (this.activeSection === 'category' && !!this.selectedCategory$.value) {
      this.activeSection = 'channels';
      return true;
    }
    if (this.activeSection === 'channels') {
      const notLastInRow = (this.activeChannelIndex + 1) % 5 !== 0;
      const notLast = this.activeChannelIndex < channels.length - 1;
      if (notLastInRow && notLast) {
        this.activeChannelIndex++;
        this.scrollChannelIntoView();
        return true;
      }
    }
    return false;
  }

  private _handleGamepadDown(channels: IChannel[]): boolean {
    if (this.activeSection === 'category') {
      this._updateCategoryIndex(true);
      return true;
    }
    if (this.activeSection === 'channels' && this.activeChannelIndex + 5 < channels.length) {
      this.activeChannelIndex += 5;
      this.scrollChannelIntoView();
      return true;
    }
    return false;
  }

  private _handleGamepadUp(channels: IChannel[]): boolean {
    if (this.activeSection === 'category') {
      this._updateCategoryIndex(false);
      return true;
    }
    if (this.activeSection === 'channels' && this.activeChannelIndex >= 5) {
      this.activeChannelIndex -= 5;
      this.scrollChannelIntoView();
      return true;
    }
    return false;
  }

  private _handleGamepadConfirm(channels: IChannel[]): boolean {
    if (this.activeSection === 'category') {
      const item = this.displayItems[this.activeCategoryIndex];
      if (item?.isGroup) this.toggleGroup(item.groupName);
      else if (item) this.selectCategory(item.data);
    } else if (this.activeSection === 'channels') {
      this._confirmAndPlay(channels[this.activeChannelIndex]);
    }
    return true;
  }

  private _handleGamepadCancel(): boolean {
    if (this.activeSection === 'channels') {
      this.activeSection = 'category';
    } else {
      firstValueFrom(this.hasFilter$).then(hasFilter => {
        if (hasFilter) {
          this.updateFilter('');
        } else {
          this.goHome();
        }
      })
    }
    return true;
  }

  private _handleGamepadStart(channels: IChannel[]): boolean {
    if (this.activeSection === 'category') {
      const item = this.displayItems[this.activeCategoryIndex];
      if (!item?.isGroup) this.showMultiChoiceDialog(item?.data.name ?? '', null);
    } else {
      const activeChannel = channels[this.activeChannelIndex] ?? null;
      this.showMultiChoiceDialog(activeChannel?.category ?? this.selectedCategory$.value!, activeChannel);
    }
    return true;
  }

  performChannelRightClick(channel: IChannel) {
    return this.showMultiChoiceDialog(channel.group, channel, false);
  }

  async performCategoryRightClick(categoryIndex: number) {
    const item = this.displayItems[categoryIndex];
    if (!item || item.isGroup) return;
    this.activeSection = 'category';
    this.activeCategoryIndex = categoryIndex;
    return this.showMultiChoiceDialog(item.data.name, null, false);
  }

  toggleGroup(groupName: string) {
    if (this._expandedGroups.has(groupName)) this._expandedGroups.delete(groupName);
    else this._expandedGroups.add(groupName);
    this._rebuildDisplayItems();
    this._cdr.markForCheck();
  }

  private _rebuildDisplayItems() {
    this.displayItems = buildCategoryDisplayItems(this._latestCategories, this._expandedGroups);
  }

  async showMultiChoiceDialog(categoryName: string, channel: IChannel | null = null, isGlobalOptions: boolean = false) {
    this._canInput$.next(false);
    let options = this.activeSection === 'channels'
      ? this._channelStartOptions
      : this._categoryStartOptions;
    if (isGlobalOptions) {
      options = this._pageSelectOptions;
    }

    const result = await this._dialogService.openMultiChoice(categoryName, channel, options);
    this._canInput$.next(true);
    if (result === null) return;

    await Promise.resolve(options[result].callback(channel));
  }

  async updateFilter(newFilter: string | Event) {
    if (!(typeof newFilter === 'string')) return;
    this._filter$.next(newFilter);
    this.resetIndexes();
  }

  async selectCategory(category: ChannelCategory, index?: number) {
    if (index !== undefined) this.activeCategoryIndex = index;
    if (this.isCategoryLocked(category)) {
      if (!await this._requirePin()) return;
      this._unlockedCategoryNames.add(category.name);
    }
    this.selectedCategory$.next(category.name);
    this.activeChannelIndex = 0;
    this.activeSection = 'channels';
    this.scrollChannelIntoView();
  }

  selectChannel(channel: IChannel, index?: number) {
    if (index !== undefined) this.activeChannelIndex = index;
    this._confirmAndPlay(channel);
  }

  private async _isXtreamPlaylist(): Promise<boolean> {
    const [playlists, playlistId] = await Promise.all([
      firstValueFrom(this._system.playlists$),
      firstValueFrom(this._system.defaultPlaylistId$),
    ]);
    const playlist = (playlists as any[]).find(p => p.id === playlistId);
    return !!(playlist?.host && playlist?.login && playlist?.password && !playlist?.isFile);
  }

  private async _confirmAndPlay(channel: IChannel) {
    if (!channel) return;

    if (this.isChannelLocked(channel)) {
      if (!await this._requirePin()) return;
      this._unlockedChannelIds.add(channel.id);
    }

    this._canInput$.next(false);
    const savedTime = channel.currentTime ?? 0;

    const isXtream = await this._isXtreamPlaylist();

    if (isXtream) {
      const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
      const infoPromise = window.electronAPI.getVodInfo(playlistId, channel.url).then(info => {
        const duration = Number(info?.duration_secs);
        if (Number.isFinite(duration) && duration > 0 && duration !== channel.duration) {
          // Provider metadata also repairs an incorrect duration saved by an earlier lookup.
          channel.duration = duration;
          window.electronAPI.updateChannelDuration(channel.id, duration);
        }
        return info;
      });
      const result = await this._dialogService.openVodInfo(channel, savedTime, infoPromise);
      if (result === null) { this._canInput$.next(true); return; }
      if ('fallback' in result) {
        // info fetch failed — fall through to old dialog below
      } else {
        this._canInput$.next(true);
        this.selectedChannel = channel;
        this.currentPlayerTime = result.startTime;
        this.isShowingPlayer$.next(true);
        this._cdr.markForCheck();
        return;
      }
    }

    let startTime = 0;
    if (savedTime > 0) {
      const choice = await this._dialogService.openMultiChoice(channel.name, null, [
        { name: this._transloco.translate('options.resumeFrom', { time: this._formatTime(savedTime) }) as string, callback: () => {} },
        { name: this._transloco.translate('options.startFromBeginning') as string, callback: () => {} },
      ]);
      if (choice === null) { this._canInput$.next(true); return; }
      startTime = choice === 0 ? savedTime : 0;
    } else {
      const confirmed = await this._dialogService.openConfirm(this._transloco.translate('options.playConfirm', { name: channel.name }) as string);
      if (!confirmed) { this._canInput$.next(true); return; }
    }

    this._canInput$.next(true);
    this.selectedChannel = channel;
    this.currentPlayerTime = startTime;
    this.isShowingPlayer$.next(true);
    this._cdr.markForCheck();
  }

  closePlayer(currentTime: number) {
    this.isShowingPlayer$.next(false);
    if (this.selectedChannel) {
      this.selectedChannel.currentTime = Math.floor(currentTime);
      window.electronAPI.updateChannelCurrentTime(this.selectedChannel.id, currentTime);
    }
    this.loadData();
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

  onCategoryHover(index: number) {
    if (this.activeSection !== 'category') return;
    this.activeCategoryIndex = index;
  }

  onChannelHover(index: number) {
    if (this.activeSection !== 'channels') return;
    this.activeChannelIndex = index;
  }

  fakePress(action: UiAction) {
    this._gamepad.setButtonPressed(action);
  }

  private resetIndexes() {
    this.activeCategoryIndex = 0;
    this.activeChannelIndex = 0;
    this.selectedCategory$.next(null);
    this.selectedChannel = null;
    this.activeSection = 'category';
    this.scrollCategoryIntoView();
  }

  private _updateCategoryIndex(isDown: boolean) {
    if (isDown) {
      this.activeCategoryIndex = this.activeCategoryIndex < this.displayItems.length - 1
        ? this.activeCategoryIndex + 1 : 0;
    } else {
      this.activeCategoryIndex = this.activeCategoryIndex > 0
        ? this.activeCategoryIndex - 1 : this.displayItems.length - 1;
    }
    this.scrollCategoryIntoView();
  }

  private scrollCategoryIntoView() {
    const el = this.categoryItems?.get(this.activeCategoryIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollChannelIntoView() {
    this._catalogue.ensureIndex(this.activeChannelIndex + 50);
    this.catalogueGrid?.scrollToItem(this.activeChannelIndex);
  }

  ngOnDestroy(): void {
    this._system.bgVideoPaused$.next(false);
    this._destroy$.next();
    this._destroy$.complete();
  }
}
