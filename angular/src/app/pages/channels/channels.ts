import { VirtualGridComponent } from '../../components/virtual-grid/virtual-grid';
import { PagedCatalogue } from '../../utils/paged-catalogue';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren, ViewChild } from '@angular/core';import { BehaviorSubject, combineLatest, distinctUntilChanged, filter, firstValueFrom, map, Observable, of, ReplaySubject, shareReplay, skip, Subject, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { ChannelCategory, EpgEntry, EpgProgram, FAVOURITES_CATEGORY, IChannel, MediaTypeEnum, SEARCH_CATEGORY } from '../../models/channel.model';
import { buildCategoryDisplayItems, CategoryDisplayItem, stripGroupPrefix } from '../../utils/category-group';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../../components/player/player';
import { Router } from '@angular/router';
import { GamepadService, UiAction } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';
import { RecordingService } from '../../services/recording.service';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { ControllerActionComponent } from '../../components/controller-action/controller-action';
import { ActionBarComponent } from '../../components/action-bar/action-bar';

// Search spans every live channel, so one or two letters would match nearly all of them.
const MIN_SEARCH_LENGTH = 3;

@Component({
  standalone: true,
  selector: 'app-channels',
  imports: [VirtualGridComponent, CommonModule, PlayerComponent, TranslocoModule, ControllerActionComponent, ActionBarComponent],
  templateUrl: './channels.html',
  styleUrl: './channels.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelsComponent implements OnInit, OnDestroy {
  @ViewChild('catalogueGrid') catalogueGrid?: VirtualGridComponent;
  private readonly _catalogue = new PagedCatalogue();
  onCatalogueRange(index: number) { this._catalogue.ensureIndex(index + 50); }
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('channelItem') channelItems!: QueryList<ElementRef<HTMLElement>>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);
  // Public: the template binds the REC badge straight from it.
  public recording = inject(RecordingService);

  private _loadData$ = new ReplaySubject<void>(1);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);
  private readonly _filter$ = new BehaviorSubject<string>('');
  private _epgTick: ReturnType<typeof setInterval> | null = null;

  private _latestCategories: ChannelCategory[] = [];
  private _latestChannels: IChannel[] = [];
  public displayItems: CategoryDisplayItem<ChannelCategory>[] = [];
  private _expandedGroups = new Set<string>();
  public stripGroupPrefix = stripGroupPrefix;

  public systemConfig = {
    isShowingHiddenChannels: false,
    isSessionUnlockedAll: false,
  }

  public videoFit: 'cover' | 'contain' = 'contain';
  private _unlockedChannelIds = new Set<number>();
  private _unlockedCategoryNames = new Set<string>();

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
    const isChannelUnlocked = this.systemConfig.isSessionUnlockedAll || this._unlockedChannelIds.has(channel.id);
    const isCategoryUnlocked = this.systemConfig.isSessionUnlockedAll || this._unlockedCategoryNames.has(channel.category);
    return !!channel.isBlocked && (isChannelUnlocked || isCategoryUnlocked);
  }

  public filter$ = this._filter$
    .asObservable()
    .pipe(distinctUntilChanged(), shareReplay({ bufferSize: 1, refCount: true }));
  public hasFilter$ = this.filter$.pipe(map(f => !!f.trim().length));

  public liveCategories$: Observable<ChannelCategory[]> = combineLatest([this._system.defaultPlaylistId$, this.filter$, this._loadData$])
    .pipe(
      switchMap(([defaultPlaylistId, f]) => window.electronAPI.getCategories(defaultPlaylistId, MediaTypeEnum.LIVE, f)),
      map(cats => cats
        .filter(c => !c.isFullyHidden || this.systemConfig.isShowingHiddenChannels)
        .map(c => ({ ...c, isFullyLocked: !!c.isFullyLocked, isFullyHidden: !!c.isFullyHidden }))
        .sort((a: any, b: any) => a.isFullyLocked - b.isFullyLocked)
      ),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

  public activeCategoryIndex: number = 0;
  public activeChannelIndex: number = 0;
  public activeSection: 'category' | 'channels' = 'category';
  public selectedChannel: IChannel | null = null;
  public notFoundImage = this._system.NOT_FOUND_IMAGE_PATH;
  public readonly FAVOURITES_CATEGORY = FAVOURITES_CATEGORY;
  public readonly SEARCH_CATEGORY = SEARCH_CATEGORY;
  public isPlayerFullscreen: boolean = false;
  public dateTime: string = "";
  public epgPrograms: Record<string, EpgProgram> = {};
  public epgAvailable = false;

  public selectedCategory$ = new BehaviorSubject<string | null>(null);
  public systemName$ = this._system.systemName$;
  public channels$ = combineLatest([this.filter$, this.selectedCategory$, this._loadData$])
    .pipe(
      distinctUntilChanged(),
      withLatestFrom(this._system.defaultPlaylistId$),
      filter(([_, defaultPlaylistId]) => !!defaultPlaylistId),
      switchMap(([[filter, category], defaultPlaylistId]) => !category ? of([]) : this._catalogue.open(defaultPlaylistId, MediaTypeEnum.LIVE, category, filter, this.systemConfig.isShowingHiddenChannels)),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  // Results span every category, so each row also says which one it comes from.
  get isSearchCategory(): boolean {
    return this.selectedCategory$.value === SEARCH_CATEGORY;
  }

  public visibleChannels$ = this.channels$
    .pipe(
      map(channels => channels.filter(c => !c.isHidden || this.systemConfig.isShowingHiddenChannels)),
      shareReplay({ bufferSize: 1, refCount: true })
    );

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
    ];
  }

  // Category-level DB operations
  private _categoryStartOptions(categoryName: string) {
    const t = this._t;
    return [
      {
        name: t('options.lockAll'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.LIVE, categoryName, true);
          this.loadData();
        }
      },
      {
        name: t('options.unlockAll'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.LIVE, categoryName, false);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllInvisible'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.LIVE, categoryName, true);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllVisible'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.LIVE, categoryName, false);
          this.loadData();
        }
      },
    ];
  }

  // Per-channel DB operations
  private _channelStartOptions(channel: IChannel | null) {
    const t = this._t;
    return [
      {
        name: channel?.isFavourite ? t('options.removeFromFavourites') : t('options.addToFavourites'),
        callback: (ch: IChannel | null) => { this._toggleFavourite(ch!); }
      },
      {
        name: t('options.lock'),
        callback: (ch: IChannel | null) => { this._blockChannel(ch!, true); }
      },
      {
        name: t('options.unlock'),
        callback: async (ch: IChannel | null) => {
          if (!await this._requirePin()) return;
          this._blockChannel(ch!, false);
        }
      },
      {
        name: t('options.makeInvisible'),
        callback: (ch: IChannel | null) => { this._hideChannel(ch!, true); }
      },
      {
        name: t('options.makeVisible'),
        callback: async (ch: IChannel | null) => {
          if (!await this._requirePin()) return;
          this._hideChannel(ch!, false);
        }
      },
      ...(this.epgAvailable ? [{
        name: t('options.showEpg'),
        callback: (ch: IChannel | null) => { this._openEpgDay(ch); }
      }] : []),
      // Recording is a while-watching action, so it is only offered for the channel on screen.
      ...(this._isPlaying(channel) ? [{
        name: this.recording.isRecording$.value ? t('options.stopRecording') : t('options.record'),
        disabled: !this.recording.isRecording$.value && !this.recording.canRecord(channel),
        // Gated for the same reason as the download option: the options dialog re-enables input
        // before the callback runs, so the page would react to keys behind the saved/failed popup.
        callback: async (ch: IChannel | null) => {
          this._canInput$.next(false);
          if (this.recording.isRecording$.value) await this.recording.stop();
          else if (ch) await this.recording.start(ch);
          this._canInput$.next(true);
          this._cdr.markForCheck();
        }
      }] : []),
    ];
  }

  private _isPlaying(channel: IChannel | null): boolean {
    return !!channel && !!this.selectedChannel && channel.id === this.selectedChannel.id;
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

  private async _toggleFavourite(channel: IChannel) {
    channel.isFavourite = !channel.isFavourite;
    await window.electronAPI.favouriteChannel(channel.id, channel.isFavourite);
    this.loadData();
  }

  private loadData() {
    this._loadData$.next();
  }

  private async _openSearch() {
    this._canInput$.next(false);
    const result = await this._dialogService.openInput(this._filter$.value, this._transloco.translate('common.search'), undefined, MIN_SEARCH_LENGTH);
    this._canInput$.next(true);
    if (typeof result === 'string') {
      this.updateFilter(result);
      this._cdr.markForCheck();
    }
  }

  // Back from the results would otherwise only leave them, and clearing the search meant
  // reopening it and deleting the text by hand.
  private async _openLeaveSearchOptions() {
    this._canInput$.next(false);
    const choice = await this._dialogService.openMultiChoice(
      this._transloco.translate('common.showingResultsFor', { filter: this._filter$.value }),
      null,
      [
        { name: this._t('channels.clearSearch'), callback: () => {} },
        { name: this._t('channels.backToCategories'), callback: () => {} },
      ],
    );
    this._canInput$.next(true);

    if (choice === 0) this.updateFilter('');
    else if (choice === 1) this.activeSection = 'category';
    this._cdr.markForCheck();
  }

  // Unlike VOD, selectedChannel is left alone: it is the stream in the preview, and clearing it
  // would stop playback (and any recording) just because the user searched.
  updateFilter(newFilter: string) {
    this._filter$.next(newFilter);
    const hasFilter = !!newFilter.trim().length;
    this.activeCategoryIndex = 0;
    this.activeChannelIndex = 0;
    this.selectedCategory$.next(hasFilter ? SEARCH_CATEGORY : null);
    this.activeSection = hasFilter ? 'channels' : 'category';
    this.scrollCategoryIntoView();
  }

  private async _openEpgDay(channel: IChannel | null) {
    if (!channel) return;
    this._canInput$.next(false);
    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
    await this._dialogService.openEpgDay(channel, playlistId);
    this._canInput$.next(true);
  }

  readonly EPG_WINDOW_MS = 2 * 60 * 60 * 1000;
  readonly EPG_PAST_MS   = 30 * 60 * 1000;

  // The channel name column takes 1/3 of the row; the EPG timeline takes 2/3.
  // Within the timeline, "now" is EPG_PAST_MS into the EPG_WINDOW_MS window.
  readonly nowLineLeft = (1 / 3 + (this.EPG_PAST_MS / this.EPG_WINDOW_MS) * (2 / 3)) * 100;

  private readonly _timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

  // Both updated together in the 30s tick
  private _now         = Date.now();
  private _windowStart = this._now - this.EPG_PAST_MS;
  private _windowEnd   = this._now + this.EPG_WINDOW_MS - this.EPG_PAST_MS;

  public epgTimeLabels: { label: string; left: number }[] = [];

  private _rebuildEpgTimeLabels(): void {
    const step = 30 * 60 * 1000;
    const firstMark = Math.ceil(this._windowStart / step) * step;
    const labels: { label: string; left: number }[] = [];
    for (let t = firstMark; t <= this._windowEnd; t += step) {
      labels.push({ label: this.formatTime(t), left: ((t - this._windowStart) / this.EPG_WINDOW_MS) * 100 });
    }
    this.epgTimeLabels = labels;
  }

  getEpg(channel: IChannel): EpgProgram | null {
    const key = channel.tvgId || channel.tvgName;
    if (!key) return null;
    return this.epgPrograms[key] ?? null;
  }

  formatTime(ms: number): string {
    return this._timeFmt.format(new Date(ms));
  }

  blockLeft(entry: EpgEntry): number {
    return (Math.max(this._windowStart, entry.start) - this._windowStart) / this.EPG_WINDOW_MS * 100;
  }

  blockWidth(entry: EpgEntry): number {
    const start = Math.max(this._windowStart, entry.start);
    const stop  = Math.min(this._windowEnd, entry.stop);
    return Math.max(0, ((stop - start) / this.EPG_WINDOW_MS) * 100);
  }

  isInWindow(entry: EpgEntry): boolean {
    return entry.start < this._windowEnd && entry.stop > this._windowStart;
  }

  private _epgRequest = 0;
  private async _loadEpg(): Promise<void> {
    const request=++this._epgRequest;
    const playlistId=await firstValueFrom(this._system.defaultPlaylistId$);
    if (!playlistId) return;
    const keys=this._latestChannels.map(c=>c.tvgId || c.tvgName || '').filter(Boolean);
    const programs=await window.electronAPI.getEpgPrograms(playlistId,keys);
    if (request!==this._epgRequest) return;
    this.epgAvailable=programs!==null;
    this.epgPrograms=programs ?? {};
    this._cdr.markForCheck();
  }

  ngOnInit() {
    this._system.bgVideoPaused$.next(true);
    this._rebuildEpgTimeLabels();
    this.loadData();
    this._system.catalogueChanged$.pipe(skip(1), takeUntil(this._destroy$)).subscribe(() => this.loadData());


    // Retick every 30s so block widths/positions shift as real time passes
    this._epgTick = setInterval(() => {
      this._now         = Date.now();
      this._windowStart = this._now - this.EPG_PAST_MS;
      this._windowEnd   = this._now + this.EPG_WINDOW_MS - this.EPG_PAST_MS;
      this._rebuildEpgTimeLabels();
      void this._loadEpg();
      this._cdr.markForCheck();
    }, 30_000);

    this.dateTime = new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date());

    this.liveCategories$
      .pipe(takeUntil(this._destroy$))
      .subscribe(cats => {
        this._latestCategories = cats;
        this._rebuildDisplayItems();
        this._cdr.markForCheck();
      });

    this.visibleChannels$
      .pipe(takeUntil(this._destroy$))
      .subscribe(channels => { this._latestChannels = channels; void this._loadEpg(); });

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (!this._canInput$.value || button === null) return;

        const channels = this._latestChannels;
        let changed = false;

        switch (button) {
          case 'tertiary':
            if (!this.isPlayerFullscreen) {
              this._openSearch();
              changed = true;
            }
            break;
          case 'l1':
          case 'left':    changed = this._handleGamepadLeft();              break;
          case 'r1':
          case 'right':   changed = this._handleGamepadRight();             break;
          case 'down':    changed = this._handleGamepadDown(channels);      break;
          case 'up':      changed = this._handleGamepadUp(channels);        break;
          case 'confirm': changed = this._handleGamepadConfirm(channels);   break;
          case 'cancel':  changed = this._handleGamepadCancel();            break;
          case 'start':   changed = this._handleGamepadStart(channels);     break;
          case 'select':  changed = this._handleGamepadSelect(); break;
          case 'secondary':
            if (this.isPlayerFullscreen) {
              this.videoFit = this.videoFit === 'cover' ? 'contain' : 'cover';
              changed = true;
            } else if (this.selectedChannel) {
              this.isPlayerFullscreen = true;
              changed = true;
            }
            break;
        }

        if (changed) this._cdr.markForCheck();
      });
  }

  private _handleGamepadLeft(): boolean {
    if (!this.isPlayerFullscreen && this.activeSection === 'channels') {
      this.activeSection = 'category';
      return true;
    }
    return false;
  }

  private _handleGamepadRight(): boolean {
    if (!this.isPlayerFullscreen && this.activeSection === 'category' && !!this.selectedCategory$.value) {
      this.activeSection = 'channels';
      return true;
    }
    return false;
  }

  private _handleGamepadDown(channels: IChannel[]): boolean {
    if (this.isPlayerFullscreen) {
      this._zapWithGuard(true, channels);
    } else if (this.activeSection === 'category') {
      this._updateCategoryIndex(true);
    } else if (this.activeSection === 'channels') {
      this._updateChannelIndex(true, channels);
    }
    return true;
  }

  private _handleGamepadUp(channels: IChannel[]): boolean {
    if (this.isPlayerFullscreen) {
      this._zapWithGuard(false, channels);
    } else if (this.activeSection === 'category') {
      this._updateCategoryIndex(false);
    } else if (this.activeSection === 'channels') {
      this._updateChannelIndex(false, channels);
    }
    return true;
  }

  private _handleGamepadConfirm(channels: IChannel[]): boolean {
    if (this.isPlayerFullscreen) return false;
    if (this.activeSection === 'category') {
      const item = this.displayItems[this.activeCategoryIndex];
      if (item?.isGroup) this.toggleGroup(item.groupName);
      else if (item) this.selectCategory(item.data);
    } else if (this.activeSection === 'channels') {
      this.selectChannel(channels[this.activeChannelIndex]);
    }
    return true;
  }

  private _handleGamepadCancel(): boolean {
    if (this.isPlayerFullscreen) {
      this.isPlayerFullscreen = false;
    } else if (this.activeSection === 'channels') {
      if (this._filter$.value.trim()) this._openLeaveSearchOptions();
      else this.activeSection = 'category';
    } else if (this._filter$.value.trim()) {
      this.updateFilter('');
    } else {
      this.goHome();
    }
    return true;
  }

  private _handleGamepadStart(channels: IChannel[]): boolean {
    if (this.activeSection === 'category') {
      const item = this.displayItems[this.activeCategoryIndex];
      // Search is not a real category, so lock/hide-all has nothing to act on.
      if (!item?.isGroup && item?.data.name !== SEARCH_CATEGORY) this.showMultiChoiceDialog(item?.data.name ?? '', null);
    } else {
      // A search with no results leaves the list empty, and the channel options need a channel.
      const activeChannel = channels[this.activeChannelIndex];
      if (!activeChannel) return false;
      this.showMultiChoiceDialog(activeChannel.category, activeChannel);
    }
    return true;
  }

  private _handleGamepadSelect() {
    if (!this.isPlayerFullscreen) {
      this.showMultiChoiceDialog('global actions', null, true);
    }
    return true;
  }

  performChannelRightClick(channel: IChannel) {
    return this.showMultiChoiceDialog(channel.category, channel, false);
  }

  async performCategoryRightClick(categoryIndex: number) {
    const item = this.displayItems[categoryIndex];
    if (!item || item.isGroup || item.data.name === SEARCH_CATEGORY) return;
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
    let options = this.activeSection === 'channels' ? this._channelStartOptions(channel) : this._categoryStartOptions(categoryName);
    if (isGlobalOptions) {
      options = this._pageSelectOptions;
    }

    const result = await this._dialogService.openMultiChoice(categoryName, channel, options);
    this._canInput$.next(true);
    if (result === null) return;

    await Promise.resolve(options[result].callback(channel));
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

  async selectChannel(channel: IChannel, index?: number) {
    if (index !== undefined) this.activeChannelIndex = index;
    if (!channel) return;

    // Re-selecting the playing channel does not restart the stream, so a recording is unaffected.
    if (channel.id !== this.selectedChannel?.id && !await this._confirmStopRecording()) return;

    if (this.isChannelLocked(channel)) {
      if (!await this._requirePin()) return;
      this._unlockedChannelIds.add(channel.id);
    }

    if (channel.id === this.selectedChannel?.id) {
      this.isPlayerFullscreen = true;
      return;
    }

    this.selectedChannel = channel;
    this.activeSection = 'channels';
  }

  /**
   * Anything that ends playback of the recorded channel has to warn first. Returns true when it is
   * safe to carry on — either nothing was recording, or the user agreed and it has been saved.
   */
  private async _confirmStopRecording(): Promise<boolean> {
    if (!this.recording.isRecording$.value) return true;

    this._canInput$.next(false);
    const confirmed = await this._dialogService.openConfirm(this._t('recordings.switchWarning'));
    this._canInput$.next(true);

    if (!confirmed) return false;

    // Silent: the confirmation already said it would be saved.
    await this.recording.stop(true);
    this._cdr.markForCheck();
    return true;
  }

  /** Zapping is guarded before the cursor moves, so declining leaves the highlight put. */
  private _zapWithGuard(isDown: boolean, channels: IChannel[]) {
    // Nothing to zap to (e.g. a search with no results) — don't offer to stop a recording for it.
    if (!channels.length) return;

    const zap = () => {
      this._updateChannelIndex(isDown, channels);
      this.selectChannel(channels[this.activeChannelIndex]);
      this._cdr.markForCheck();
    };

    if (!this.recording.isRecording$.value) return zap();
    this._confirmStopRecording().then(ok => { if (ok) zap(); });
  }

  goHome() {
    this._confirmStopRecording().then(ok => {
      if (ok) this._router.navigateByUrl('/home');
    });
  }

  playerClicked() {
    this.isPlayerFullscreen = !this.isPlayerFullscreen;
  }

  fakePress(action: UiAction) {
    this._gamepad.setButtonPressed(action);
  }

  private scrollCategoryIntoView() {
    const el = this.categoryItems?.get(this.activeCategoryIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollChannelIntoView() {
    this._catalogue.ensureIndex(this.activeChannelIndex + 50);
    this.catalogueGrid?.scrollToItem(this.activeChannelIndex);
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

  private _updateChannelIndex(isPositive: boolean, channels: IChannel[]) {
    if (!isPositive) {
      this.activeChannelIndex = this.activeChannelIndex > 0
        ? this.activeChannelIndex - 1 : channels.length - 1;
    } else {
      this.activeChannelIndex = this.activeChannelIndex < channels.length - 1
        ? this.activeChannelIndex + 1 : 0;
    }
    this.scrollChannelIntoView();
  }

  ngOnDestroy(): void {
    this._epgRequest++;
    this._system.bgVideoPaused$.next(false);
    if (this._epgTick) clearInterval(this._epgTick);
    // Leaving the page ends playback, so save whatever was being recorded. No dialog is possible
    // at this point — the paths that can ask have already done so.
    if (this.recording.isRecording$.value) void this.recording.stop(true);
    this._destroy$.next();
    this._destroy$.complete();
  }
}
