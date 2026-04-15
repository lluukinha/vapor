import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren } from '@angular/core';
import { BehaviorSubject, combineLatest, distinctUntilChanged, filter, firstValueFrom, from, map, Observable, of, ReplaySubject, shareReplay, skip, Subject, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { IChannel, ISeriesSeason, ISeriesShow, MediaTypeEnum, SeriesCategory } from '../../models/channel.model';
import { buildCategoryDisplayItems, CategoryDisplayItem, stripGroupPrefix } from '../../utils/category-group';
import { CommonModule } from '@angular/common';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { GamepadService } from '../../services/gamepad.service';
import { VodPlayerComponent } from '../../components/vod-player/vod-player';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

@Component({
  standalone: true,
  selector: 'app-series',
  imports: [CommonModule, VodPlayerComponent, TranslocoModule, MatProgressSpinnerModule],
  templateUrl: './series.html',
  styleUrl: './series.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeriesComponent implements OnInit, OnDestroy {
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('seriesItem') seriesItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('seasonsItem') seasonItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('episodesItem') episodeItems!: QueryList<ElementRef<HTMLElement>>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);
  private _system = inject(SystemService);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);

  private _loadData$ = new ReplaySubject<void>(1);
  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);
  private readonly _filter$ = new BehaviorSubject<string>('');


  private _unlockedChannelIds = new Set<number>();
  private _unlockedCategoryNames = new Set<string>();
  private _latestCategories: SeriesCategory[] = [];
  private _latestSeries: ISeriesShow[] = [];

  public systemConfig = {
    isShowingHiddenChannels: false,
    isSessionUnlockedAll: false,
  };

  public isShowingPlayer$ = new BehaviorSubject<boolean>(false);
  public currentPlayerTime$ = new BehaviorSubject<number>(0);
  public systemName$ = this._system.systemName$;

  public notFoundImage = this._system.NOT_FOUND_IMAGE_PATH;
  public Math = Math;
  public activeCategoryIndex: number = 0;
  public activeSeriesIndex: number = 0;
  public activeSeasonIndex: number = 0;
  public activeEpisodeIndex: number = 0;
  public activeSection: 'category' | 'series' | 'seasons' | 'episodes' = 'category';
  public selectedSeries: ISeriesShow | null = null;
  public loadingSeriesName: string | null = null;
  public fetchError: string | null = null;
  public selectedSeriesInfo: { cover: string; backdrop: string; plot: string; cast: string; director: string; genre: string; releaseDate: string; rating: string } | null = null;
  private _seriesInfoMap: Record<string, { episodesFetched: number; [key: string]: any }> = {};
  public displayItems: CategoryDisplayItem<SeriesCategory>[] = [];
  private _expandedGroups = new Set<string>();
  public stripGroupPrefix = stripGroupPrefix;
  public selectedSeason: ISeriesSeason | null = null;
  public selectedChannel: IChannel | null = null;

  public filter$ = this._filter$
    .asObservable()
    .pipe(
      distinctUntilChanged(),
      shareReplay(1)
    );
  public hasFilter$ = this.filter$.pipe(map(f => !!f.trim().length));

  public selectedCategory$ = new BehaviorSubject<string | null>(null);

  public readonly CONTINUE_WATCHING = 'Continue watching';

  get isContinueWatching(): boolean {
    return this.selectedCategory$.value === this.CONTINUE_WATCHING;
  }

  getResumeEpisode(show: ISeriesShow): IChannel | null {
    for (const season of show.seasons) {
      const ep = season.episodes.find(e => (e.currentTime ?? 0) > 0);
      if (ep) return ep;
    }
    return show.seasons[0]?.episodes[0] ?? null;
  }

  resumeLabel(show: ISeriesShow): string {
    const ep = this.getResumeEpisode(show);
    return ep ? `S${ep.season}-EP${ep.episode}` : '';
  }

  public filteredCategories$: Observable<SeriesCategory[]> = combineLatest([this.filter$, this._loadData$])
    .pipe(
      withLatestFrom(this._system.defaultPlaylistId$),
      switchMap(([[f], defaultPlaylistId]) => from(Promise.all([
        window.electronAPI.getCategories(defaultPlaylistId, MediaTypeEnum.SERIES, f) as unknown as Promise<any[]>,
        window.electronAPI.getResumeChannels(defaultPlaylistId, MediaTypeEnum.SERIES) as unknown as Promise<IChannel[]>,
      ]))),
      map(([cats, resumeChannels]) => {
        const filtered = cats
          .filter((c: any) => !c.isFullyHidden || this.systemConfig.isShowingHiddenChannels)
          .map((c: any) => ({ ...c, isFullyLocked: !!c.isFullyLocked, isFullyHidden: !!c.isFullyHidden }))
          .sort((a: any, b: any) => a.isFullyLocked - b.isFullyLocked);
        const uniqueShows = new Set(resumeChannels.map(c => c.show).filter(Boolean));
        if (uniqueShows.size > 0 && !this._filter$.value.trim()) {
          return [{ name: this.CONTINUE_WATCHING, quantity: uniqueShows.size }, ...filtered] as SeriesCategory[];
        }
        return filtered as SeriesCategory[];
      }),
      shareReplay(1)
    );

  private _channels$ = combineLatest([this.filter$, this.selectedCategory$, this._loadData$])
    .pipe(
      distinctUntilChanged(),
      withLatestFrom(this._system.defaultPlaylistId$),
      filter(([_, defaultPlaylistId]) => !!defaultPlaylistId),
      switchMap(([[filter, category], defaultPlaylistId]) => {
        if (!category) return of([]);
        if (category === this.CONTINUE_WATCHING) {
          return window.electronAPI.getResumeChannels(defaultPlaylistId, MediaTypeEnum.SERIES) as unknown as Observable<IChannel[]>;
        }
        return window.electronAPI.getChannels(defaultPlaylistId, MediaTypeEnum.SERIES, category!, filter);
      }),
      shareReplay(1)
    );

  public series$ = this._channels$
    .pipe(
      map(channels => this.setSeasonsFromSeries(channels)),
      shareReplay(1)
    );

  public isCategoryLocked(cat: SeriesCategory): boolean {
    return !!cat.isFullyLocked
      && !this.systemConfig.isSessionUnlockedAll
      && !this._unlockedCategoryNames.has(cat.name);
  }

  public isCategoryUnlocked(cat: SeriesCategory): boolean {
    return !!cat.isFullyLocked && (this.systemConfig.isSessionUnlockedAll || this._unlockedCategoryNames.has(cat.name));
  }

  public isChannelLocked(channel: IChannel): boolean {
    return !!channel.isBlocked
      && !this.systemConfig.isSessionUnlockedAll
      && !this._unlockedChannelIds.has(channel.id)
      && !this._unlockedCategoryNames.has(channel.category);
  }

  public isChannelUnlocked(channel: IChannel): boolean {
    return !!channel.isBlocked && (this.systemConfig.isSessionUnlockedAll || this._unlockedChannelIds.has(channel.id))
  }

  private get _t() {
    return (k: string) => this._transloco.translate(k) as string;
  }

  // Session-only toggles — no DB changes
  private get _pageSelectOptions() {
    const t = this._t;
    return [
      {
        name: t('options.showAllInvisibleEpisodes'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this.systemConfig.isShowingHiddenChannels = true;
          this.loadData();
        }
      },
      {
        name: t('options.hideAllInvisibleEpisodes'),
        callback: (_channel: IChannel | null) => {
          this.systemConfig.isShowingHiddenChannels = false;
          this.loadData();
        }
      },
      {
        name: t('options.unlockAllLockedEpisodes'),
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
          await window.electronAPI.clearAllProgress(playlistId, MediaTypeEnum.SERIES);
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
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.SERIES, categories[this.activeCategoryIndex].name, true);
          this.loadData();
        }
      },
      {
        name: t('options.unlockAll'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const categories = await firstValueFrom(this.filteredCategories$);
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.SERIES, categories[this.activeCategoryIndex].name, false);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllInvisible'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.SERIES, categories[this.activeCategoryIndex].name, true);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllVisible'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const categories = await firstValueFrom(this.filteredCategories$);
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.SERIES, categories[this.activeCategoryIndex].name, false);
          this.loadData();
        }
      },
    ];
  }

  // Per-episode DB operations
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
    this.loadData();
    this._system.defaultPlaylistId$.pipe(
      filter(id => !!id),
      takeUntil(this._destroy$)
    ).subscribe(async id => {
      this._seriesInfoMap = await window.electronAPI.getSeriesInfoMap(id!);
      this._cdr.markForCheck();
    });

    this.filteredCategories$
      .pipe(takeUntil(this._destroy$))
      .subscribe(cats => {
        this._latestCategories = cats;
        this._rebuildDisplayItems();
        this._cdr.markForCheck();
      });

    this.series$
      .pipe(takeUntil(this._destroy$))
      .subscribe(series => this._latestSeries = series);

    this._gamepad.buttonPressed$
      .pipe(
        withLatestFrom(this.isShowingPlayer$),
        filter(([_, isShowingPlayer]) => !isShowingPlayer),
        takeUntil(this._destroy$)
      )
      .subscribe(async ([button]) => {
        if (!this._canInput$.value || button === null) return;

        const series = this._latestSeries;
        let changed = false;

        switch (button) {
          case 'tertiary': this._openSearch(); changed = true;                          break;
          case 'left':     changed = this._handleGamepadLeft(series);                   break;
          case 'right':    changed = this._handleGamepadRight(series);                  break;
          case 'down':     changed = this._handleGamepadDown(series);                   break;
          case 'up':       changed = this._handleGamepadUp(series);                     break;
          case 'confirm':  changed = this._handleGamepadConfirm(series);                break;
          case 'cancel':   changed = this._handleGamepadCancel();                       break;
          case 'start':    changed = await this._handleGamepadStart(series);            break;
          case 'select':   this.showMultiChoiceDialog('global actions', null, true); changed = true; break;
        }

        if (changed) this._cdr.markForCheck();
      });
  }

  private _handleGamepadLeft(series: ISeriesShow[]): boolean {
    switch (this.activeSection) {
      case 'category': return false;
      case 'series':
        if (this.isContinueWatching) {
          if (this.activeSeriesIndex % 4 === 0) {
            this.activeSection = 'category';
          } else {
            this.activeSeriesIndex -= 1;
            this.scrollSeriesIntoView();
          }
        } else {
          this.activeSection = 'category';
        }
        return true;
      case 'seasons':
        this.activeSection = 'series';
        return true;
      case 'episodes':
        if (this.activeEpisodeIndex % 3 === 0) {
          this.activeSection = 'series';
        } else {
          this.activeEpisodeIndex -= 1;
          this.scrollEpisodesIntoView();
        }
        return true;
    }
  }

  private _handleGamepadRight(series: ISeriesShow[]): boolean {
    switch (this.activeSection) {
      case 'category':
        if (!!this.selectedCategory$.value && !!series?.length) {
          this.activeSection = 'series';
          return true;
        }
        return false;
      case 'series':
        if (this.isContinueWatching) {
          const seriesCount = series?.length || 0;
          const notLastInRow = (this.activeSeriesIndex + 1) % 4 !== 0;
          const notLast = this.activeSeriesIndex < seriesCount - 1;
          if (notLastInRow && notLast) {
            this.activeSeriesIndex += 1;
            this.scrollSeriesIntoView();
            return true;
          }
          return false;
        } else if (!!this.selectedSeries && !!this.selectedSeries.seasons?.length) {
          this.activeSection = this.isSingleSeason ? 'episodes' : 'seasons';
          return true;
        }
        return false;
      case 'seasons':
        if (!!this.selectedSeason) {
          this.activeSection = 'episodes';
          return true;
        }
        return false;
      case 'episodes': {
        const episodeCount = (this.selectedSeason?.episodes || []).length;
        const notLastInRow = (this.activeEpisodeIndex + 1) % 3 !== 0;
        const notLast = this.activeEpisodeIndex < episodeCount - 1;
        if (notLastInRow && notLast) {
          this.activeEpisodeIndex += 1;
          this.scrollEpisodesIntoView();
          return true;
        }
        return false;
      }
    }
  }

  private _handleGamepadDown(series: ISeriesShow[]): boolean {
    switch (this.activeSection) {
      case 'category':
        this._updateCategoryIndex(true);
        return true;
      case 'series':
        if (this.isContinueWatching) {
          const nextIndex = this.activeSeriesIndex + 4;
          if (nextIndex < series.length) {
            this.activeSeriesIndex = nextIndex;
            this.scrollSeriesIntoView();
            return true;
          }
          return false;
        } else {
          this.activeSeriesIndex = this.activeSeriesIndex < series.length - 1 ? this.activeSeriesIndex + 1 : 0;
          this.scrollSeriesIntoView();
          return true;
        }
      case 'seasons': {
        const seasonCount = (this.selectedSeries?.seasons || []).length;
        if (this.activeSeasonIndex < seasonCount - 1) {
          this.activeSeasonIndex += 1;
          this.scrollSeasonsIntoView();
          return true;
        }
        return false;
      }
      case 'episodes': {
        const episodes = this.selectedSeason?.episodes || [];
        const lastRowStart = Math.floor((episodes.length - 1) / 3) * 3;
        if (this.activeEpisodeIndex < lastRowStart) {
          this.activeEpisodeIndex = Math.min(this.activeEpisodeIndex + 3, episodes.length - 1);
          this.scrollEpisodesIntoView();
          return true;
        } else if (this.activeSeasonIndex < (this.selectedSeries?.seasons || []).length - 1) {
          this.activeSection = 'seasons';
          this.selectedSeason = null;
          this.activeSeasonIndex += 1;
          this.scrollSeasonsIntoView();
          return true;
        }
        return false;
      }
    }
  }

  private _handleGamepadUp(series: ISeriesShow[]): boolean {
    switch (this.activeSection) {
      case 'category':
        this._updateCategoryIndex(false);
        return true;
      case 'series':
        if (this.isContinueWatching) {
          if (this.activeSeriesIndex >= 4) {
            this.activeSeriesIndex -= 4;
            this.scrollSeriesIntoView();
            return true;
          }
          return false;
        } else {
          this.activeSeriesIndex = this.activeSeriesIndex > 0 ? this.activeSeriesIndex - 1 : series.length - 1;
          this.scrollSeriesIntoView();
          return true;
        }
      case 'seasons':
        if (this.activeSeasonIndex > 0) {
          this.activeSeasonIndex -= 1;
          this.scrollSeasonsIntoView();
          return true;
        }
        return false;
      case 'episodes':
        if (this.activeEpisodeIndex >= 3) {
          this.activeEpisodeIndex -= 3;
          this.scrollEpisodesIntoView();
          return true;
        } else if (!this.isSingleSeason) {
          this.activeSection = 'seasons';
          this.selectedSeason = null;
          this.scrollSeasonsIntoView();
          return true;
        }
        // single season + first row: stay put
        return false;
    }
  }

  private _handleGamepadConfirm(series: ISeriesShow[]): boolean {
    switch (this.activeSection) {
      case 'category': {
        const item = this.displayItems[this.activeCategoryIndex];
        if (item?.isGroup) this.toggleGroup(item.groupName);
        else if (item) this.selectCategory(item.data);
        return true;
      }
      case 'series':
        if (this.isContinueWatching) {
          this.playResumeSeries(series[this.activeSeriesIndex]);
        } else {
          this.selectSeries(series[this.activeSeriesIndex]);
        }
        return true;
      case 'seasons': {
        const season = this.selectedSeries!.seasons[this.activeSeasonIndex];
        if (this.selectedSeason?.season === season.season) {
          this.selectedSeason = null; // collapse
        } else {
          this.selectSeason(season);
          this.activeSection = 'episodes'; // expand and enter
        }
        return true;
      }
      case 'episodes': {
        const episode = this.selectedSeason!.episodes[this.activeEpisodeIndex];
        this._confirmAndPlay(episode);
        return true;
      }
    }
  }

  private _handleGamepadCancel(): boolean {
    switch (this.activeSection) {
      case 'category':
        this.goHome();
        return true;
      case 'series':
        this.activeSection = 'category';
        return true;
      case 'seasons':
        this.activeSection = 'series';
        return true;
      case 'episodes':
        if (this.isSingleSeason) {
          this.activeSection = 'series';
        } else {
          this.selectedSeason = null;
          this.activeSection = 'seasons';
        }
        return true;
    }
  }

  private async _handleGamepadStart(series: ISeriesShow[]): Promise<boolean> {
    if (this.isContinueWatching && this.activeSection === 'series') {
      this._canInput$.next(false);
      const result = await this._dialogService.openMultiChoice(
        series[this.activeSeriesIndex]?.name ?? '',
        null,
        [{ name: this._transloco.translate('options.removeFromHistory') as string, callback: async () => {} }]
      );
      this._canInput$.next(true);
      if (result === 0) await this.removeFromContinueWatching(series[this.activeSeriesIndex]);
    } else {
      const episode = this.activeSection === 'episodes'
        ? this.selectedSeason?.episodes[this.activeEpisodeIndex] ?? null
        : null;
      this.showMultiChoiceDialog(this.selectedCategory$.value ?? '', episode);
    }
    return true;
  }

  performEpisodeRightClick(episode: IChannel) {
    return this.showMultiChoiceDialog(episode.group, episode, false);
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
    let options = (this.activeSection === 'episodes' || this.activeSection === 'seasons')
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

  async selectCategory(category: SeriesCategory, index?: number) {
    if (index !== undefined) this.activeCategoryIndex = index;
    this.fetchError = null;
    if (this.isCategoryLocked(category)) {
      if (!await this._requirePin()) return;
      this._unlockedCategoryNames.add(category.name);
    }
    this.selectedCategory$.next(category.name);
    this.activeSeriesIndex = 0;
    this.activeSeasonIndex = 0;
    this.activeEpisodeIndex = 0;
    this.selectedSeries = null;
    this.selectedSeason = null;
    this.selectedChannel = null;
    this.activeSection = 'series';
    this.scrollSeriesIntoView();
  }

  get isSingleSeason(): boolean {
    return (this.selectedSeries?.seasons?.length ?? 0) === 1;
  }

  async selectSeries(series: ISeriesShow, index?: number) {
    if (index !== undefined) this.activeSeriesIndex = index;
    this.fetchError = null;
    this.selectedSeries = series;
    this.activeSeasonIndex = 0;
    this.activeEpisodeIndex = 0;
    this.selectedSeason = null;
    this.selectedChannel = null;
    if (this.isContinueWatching) return;

    const seriesInfo = this._seriesInfoMap[series.name];
    this.selectedSeriesInfo = seriesInfo ? {
      cover:       seriesInfo['cover']       ?? '',
      backdrop:    seriesInfo['backdrop']    ?? '',
      plot:        seriesInfo['plot']        ?? '',
      cast:        seriesInfo['cast']        ?? '',
      director:    seriesInfo['director']    ?? '',
      genre:       seriesInfo['genre']       ?? '',
      releaseDate: seriesInfo['releaseDate'] ?? '',
      rating:      seriesInfo['rating']      ?? '',
    } : null;
    const needsFetch = seriesInfo && seriesInfo.episodesFetched === 0;

    if (needsFetch) {
      const placeholder = series.seasons[0]?.episodes[0];
      if (!placeholder) return;

      this._canInput$.next(false);
      this.loadingSeriesName = series.name;
      this._cdr.markForCheck();

      const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
      const result = await window.electronAPI.fetchSeriesEpisodes(playlistId, placeholder.id);

      this.loadingSeriesName = null;

      if (result?.success) {
        this._seriesInfoMap[series.name] = { ...seriesInfo, episodesFetched: 1 };
        this.loadData();
        const updated = await firstValueFrom(this.series$.pipe(skip(1)));
        const fresh = updated.find(s => s.name === series.name);
        if (fresh) {
          this.selectedSeries = fresh;
          if (fresh.seasons.length === 1) {
            this.selectedSeason = fresh.seasons[0];
            this.activeSection = 'episodes';
            this.scrollEpisodesIntoView();
          } else {
            this.activeSection = 'seasons';
            this.scrollSeasonsIntoView();
          }
        }
      } else {
        this.fetchError = series.name;
        this.selectedSeries = null;
        this.selectedSeason = null;
        this.activeSection = 'series';
        this.scrollSeriesIntoView();
      }

      this._canInput$.next(true);
      this._cdr.markForCheck();
      return;
    }

    if (series.seasons?.length === 1) {
      this.selectedSeason = series.seasons[0];
      this.activeSection = 'episodes';
      this.scrollEpisodesIntoView();
    } else {
      this.activeSection = 'seasons';
      this.scrollSeasonsIntoView();
    }
  }

  async removeFromContinueWatching(show: ISeriesShow) {
    const currentIndex = this.activeSeriesIndex;
    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);

    const nextSeries$ = firstValueFrom(this.series$.pipe(skip(1)));
    await window.electronAPI.clearSeriesProgress(playlistId, show.name);
    this.loadData();

    const updated = await nextSeries$;
    if (updated.length === 0) {
      this.activeSection = 'category';
      this.activeCategoryIndex = 0;
      this.scrollCategoryIntoView();
    } else {
      this.activeSeriesIndex = Math.min(currentIndex, updated.length - 1);
      this.scrollSeriesIntoView();
    }
    this._cdr.markForCheck();
  }

  async playResumeSeries(show: ISeriesShow) {
    const ep = this.getResumeEpisode(show);
    if (!ep) return;

    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
    const allEpisodes = await window.electronAPI.getShowEpisodes(playlistId, show.name);
    const fullShow = this.setSeasonsFromSeries(allEpisodes)[0] ?? show;

    this.selectedSeries = fullShow;
    const targetSeason = fullShow.seasons.find(s => s.episodes.some(e => e.id === ep.id));
    this.selectedSeason = targetSeason ?? fullShow.seasons[0] ?? null;
    const epInSeason = this.selectedSeason?.episodes.find(e => e.id === ep.id) ?? ep;

    this._confirmAndPlay(epInSeason);
  }

  selectSeason(season: ISeriesSeason, index?: number) {
    if (index !== undefined) this.activeSeasonIndex = index;
    this.selectedSeason = season;
    this.activeEpisodeIndex = 0;
    this.selectedChannel = null;
    this.scrollEpisodesIntoView();
  }

  async selectChannel(episode: IChannel, index?: number) {
    if (index !== undefined) this.activeEpisodeIndex = index;
    this._confirmAndPlay(episode);
  }

  get hasPreviousEpisode(): boolean {
    if (!this.selectedChannel || !this.selectedSeason || !this.selectedSeries) return false;
    const epIdx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    if (epIdx > 0) return true;
    const seasonIdx = this.selectedSeries.seasons.findIndex(s => s.season === this.selectedSeason!.season);
    return seasonIdx > 0;
  }

  get hasNextEpisode(): boolean {
    if (!this.selectedChannel || !this.selectedSeason || !this.selectedSeries) return false;
    const epIdx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    if (epIdx < this.selectedSeason.episodes.length - 1) return true;
    const seasonIdx = this.selectedSeries.seasons.findIndex(s => s.season === this.selectedSeason!.season);
    return seasonIdx < this.selectedSeries.seasons.length - 1;
  }

  goToPreviousEpisode(currentTime: number) {
    if (!this.selectedSeason || !this.selectedSeries || !this.selectedChannel) return;

    const currentEpisode = this.selectedChannel;
    window.electronAPI.updateChannelCurrentTime(currentEpisode.id, currentTime);
    currentEpisode.currentTime = Math.floor(currentTime);

    const epIdx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    let prevEpisode: IChannel | null = null;

    if (epIdx > 0) {
      prevEpisode = this.selectedSeason.episodes[epIdx - 1];
      this.activeEpisodeIndex = epIdx - 1;
    } else {
      const seasonIdx = this.selectedSeries.seasons.findIndex(s => s.season === this.selectedSeason!.season);
      if (seasonIdx > 0) {
        const prevSeason = this.selectedSeries.seasons[seasonIdx - 1];
        this.selectedSeason = prevSeason;
        this.activeSeasonIndex = seasonIdx - 1;
        prevEpisode = prevSeason.episodes[prevSeason.episodes.length - 1];
        this.activeEpisodeIndex = prevSeason.episodes.length - 1;
      }
    }

    if (!prevEpisode) return;
    this.currentPlayerTime$.next(0);
    this.selectedChannel = prevEpisode;
    this._cdr.markForCheck();
  }

  goToNextEpisode(currentTime: number) {
    if (!this.selectedSeason || !this.selectedSeries || !this.selectedChannel) return;

    const previousEpisode = this.selectedChannel;
    window.electronAPI.updateChannelCurrentTime(previousEpisode.id, currentTime);
    previousEpisode.currentTime = Math.floor(currentTime);

    const epIdx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    let nextEpisode: IChannel | null = null;

    if (epIdx < this.selectedSeason.episodes.length - 1) {
      nextEpisode = this.selectedSeason.episodes[epIdx + 1];
      this.activeEpisodeIndex = epIdx + 1;
    } else {
      const seasonIdx = this.selectedSeries.seasons.findIndex(s => s.season === this.selectedSeason!.season);
      if (seasonIdx < this.selectedSeries.seasons.length - 1) {
        const nextSeason = this.selectedSeries.seasons[seasonIdx + 1];
        this.selectedSeason = nextSeason;
        this.activeSeasonIndex = seasonIdx + 1;
        nextEpisode = nextSeason.episodes[0];
        this.activeEpisodeIndex = 0;
      }
    }

    if (!nextEpisode) return;
    this.currentPlayerTime$.next(0);
    this.selectedChannel = nextEpisode;
    this._cdr.markForCheck();
  }

  private async _confirmAndPlay(episode: IChannel) {
    if (!episode) return;

    if (this.isChannelLocked(episode)) {
      if (!await this._requirePin()) return;
      this._unlockedChannelIds.add(episode.id);
    }

    this._canInput$.next(false);
    const savedTime = episode.currentTime ?? 0;
    let startTime = 0;

    if (savedTime > 0) {
      const choice = await this._dialogService.openMultiChoice(episode.name, null, [
        { name: this._transloco.translate('options.resumeFrom', { time: this._formatTime(savedTime) }) as string, callback: () => {} },
        { name: this._transloco.translate('options.startFromBeginning') as string, callback: () => {} },
      ]);
      if (choice === null) { this._canInput$.next(true); return; }
      startTime = choice === 0 ? savedTime : 0;
    } else {
      const confirmed = await this._dialogService.openConfirm(this._transloco.translate('options.playConfirm', { name: episode.name }) as string);
      if (!confirmed) { this._canInput$.next(true); return; }
    }

    this._canInput$.next(true);
    this.selectedChannel = episode;
    this.currentPlayerTime$.next(startTime);
    this.isShowingPlayer$.next(true);
    this._cdr.markForCheck();
  }

  goHome() {
    this._router.navigateByUrl('home');
  }

  async closePlayer(currentTime: number) {
    this.activeSection = this.isContinueWatching ? 'series' : 'episodes';
    this.isShowingPlayer$.next(false);
    if (this.selectedChannel) {
      this.selectedChannel.currentTime = Math.floor(currentTime);
      await window.electronAPI.updateChannelCurrentTime(this.selectedChannel.id, currentTime);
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

private resetIndexes() {
    this.activeCategoryIndex = 0;
    this.activeSeriesIndex = 0;
    this.activeSeasonIndex = 0;
    this.activeEpisodeIndex = 0;
    this.selectedCategory$.next(null);
    this.selectedSeries = null;
    this.selectedSeason = null;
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

  private scrollSeriesIntoView() {
    const el = this.seriesItems?.get(this.activeSeriesIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollSeasonsIntoView() {
    const el = this.seasonItems?.get(this.activeSeasonIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollEpisodesIntoView() {
    const el = this.episodeItems?.get(this.activeEpisodeIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }

  private setSeasonsFromSeries(channels: IChannel[]): ISeriesShow[] {
    const visible = channels.filter(c => !c.isHidden || this.systemConfig.isShowingHiddenChannels);
    const seriesList: ISeriesShow[] = [];

    visible.forEach(c => {
      let series = seriesList?.find(s => s.name === c.show);

      if (!!series && series.logo.length === 0 && c.logo!.length > 0) {
        series.logo = c.logo!;
      } else if (!series) {
        series = { name: c.show!, seasons: [], logo: c.logo! };
        seriesList.push(series);
      }

      let seasonObj = series.seasons.find(s => s.season === c.season);
      if (!seasonObj) {
        seasonObj = { season: c.season!, episodes: [] };
        series.seasons!.push(seasonObj);
      }

      seasonObj.episodes.push({ ...{ ...c, type: MediaTypeEnum.SERIES } as IChannel, episode: c.episode });
      return seasonObj;
    });

    return seriesList.sort((a, b) => a.name.localeCompare(b.name));
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
