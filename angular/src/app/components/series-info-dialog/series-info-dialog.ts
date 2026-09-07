import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, AfterViewInit, ViewChild, QueryList, ViewChildren } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Subject, takeUntil } from 'rxjs';
import { TranslocoModule } from '@jsverse/transloco';
import { GamepadService } from '../../services/gamepad.service';
import { IChannel, ISeriesSeason, ISeriesShow } from '../../models/channel.model';

export interface SeriesInfoData {
  cover: string;
  backdrop: string;
  plot: string;
  cast: string;
  director: string;
  genre: string;
  releaseDate: string;
  rating: string;
}

export interface SeriesInfoDialogData {
  show: ISeriesShow;
  seriesInfo: SeriesInfoData | null;
  resumeEpisode: IChannel | null;
  resumeTime: number;
  /**
   * Opens the options list for the highlighted episode or season. Supplied by the page so the
   * option lists stay where all the others live, and so this dialog needs no extra services.
   */
  onOptions?: (target: { episode?: IChannel; season?: ISeriesSeason }) => Promise<void>;
}

export type SeriesInfoDialogResult = { episode: IChannel; startTime: number } | null;

@Component({
  standalone: true,
  selector: 'app-series-info-dialog',
  imports: [CommonModule, TranslocoModule],
  templateUrl: './series-info-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeriesInfoDialog implements AfterViewInit, OnDestroy {
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;
  @ViewChildren('seasonItem') seasonItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('episodeItem') episodeItems!: QueryList<ElementRef<HTMLElement>>;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  // Cleared while a popup of ours is open, so only the topmost dialog reacts to a button press.
  private _canInput = true;

  public activeView: 'info' | 'seasons' = 'info';
  public activeButtonIndex: number = 1;

  // Seasons view state
  public activeSeasonIndex: number = 0;
  public activeEpisodeIndex: number = 0;
  public activeSeasonSection: 'seasons' | 'episodes' = 'seasons';
  public selectedSeason: ISeriesSeason | null = null;
  public Math = Math;
  public notFoundImage = 'assets/images/not-found.png';

  get show(): ISeriesShow { return this._data.show; }
  get seriesInfo(): SeriesInfoData | null { return this._data.seriesInfo; }
  get resumeEpisode(): IChannel | null { return this._data.resumeEpisode; }
  get resumeTime(): number { return this._data.resumeTime; }
  get hasResume(): boolean { return !!this.resumeEpisode; }

  get poster(): string {
    return this.seriesInfo?.cover || this.show.logo || '';
  }

  get backdrop(): string {
    return this.seriesInfo?.backdrop || '';
  }

  get year(): string {
    return this.seriesInfo?.releaseDate?.split('-')[0] || '';
  }

  get rating(): string {
    return this.seriesInfo?.rating ? parseFloat(this.seriesInfo.rating).toFixed(1) : '';
  }

  get buttonCount(): number {
    return 3; // back, play/continue, seasons
  }

  get seasonsButtonIndex(): number {
    return 2;
  }

  get firstEpisode(): IChannel | null {
    return this.show.seasons?.[0]?.episodes?.[0] ?? null;
  }

  get isSingleSeason(): boolean {
    return (this.show.seasons?.length ?? 0) === 1;
  }

  get resumeLabel(): string {
    if (!this.resumeEpisode) return '';
    const base = `S${this.resumeEpisode.season}-EP${this.resumeEpisode.episode}`;
    return this.resumeTime > 0 ? `${base} (${this.formatTime(this.resumeTime)})` : base;
  }

  formatTime(seconds: number): string {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  constructor(
    public dialogRef: MatDialogRef<SeriesInfoDialog>,
    @Inject(MAT_DIALOG_DATA) private _data: SeriesInfoDialogData,
  ) {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        this._handleGamepad(button);
        this._cdr.markForCheck();
      });
  }

  ngAfterViewInit() {
    this.containerRef.nativeElement.focus();
  }

  private _handleGamepad(button: string | null) {
    if (!button || !this._canInput) return;
    if (this.activeView === 'info') {
      this._handleInfoGamepad(button);
    } else {
      this._handleSeasonsGamepad(button);
    }
  }

  private _handleInfoGamepad(button: string) {
    switch (button) {
      case 'left':    this.activeButtonIndex = Math.max(0, this.activeButtonIndex - 1); break;
      case 'right':   this.activeButtonIndex = Math.min(this.buttonCount - 1, this.activeButtonIndex + 1); break;
      case 'confirm': this._triggerInfoButton(); break;
      case 'cancel':  this.dialogRef.close(null); break;
    }
  }

  private _triggerInfoButton() {
    if (this.activeButtonIndex === 0) {
      this.dialogRef.close(null);
    } else if (this.activeButtonIndex === 1) {
      this.hasResume ? this.continueWatching() : this.playFirst();
    } else {
      this.openSeasons();
    }
  }

  private _handleSeasonsGamepad(button: string) {
    switch (button) {
      case 'cancel':  this._seasonsBack(); break;
      case 'up':      this._seasonsUp(); break;
      case 'down':    this._seasonsDown(); break;
      case 'left':    this._seasonsLeft(); break;
      case 'right':   this._seasonsRight(); break;
      case 'confirm': this._seasonsConfirm(); break;
      case 'start':   this._openSeasonsOptions(); break;
    }
  }

  /**
   * Enter opens the options list for whatever is highlighted — an episode or a whole season —
   * matching how every other page behaves. This dialog stays open behind the popup, so its input
   * has to be gated: buttonPressed$ is global and both dialogs would act on one press.
   */
  private async _openSeasonsOptions() {
    if (!this._data.onOptions) return;

    const target = this.activeSeasonSection === 'episodes'
      ? { episode: this._activeEpisodes()[this.activeEpisodeIndex] }
      : { season: this.show.seasons[this.activeSeasonIndex] };

    if (!target.episode && !target.season) return;

    this._canInput = false;
    try {
      await this._data.onOptions(target);
    } finally {
      this._canInput = true;
      this._cdr.markForCheck();
    }
  }

  private _seasonsBack() {
    if (this.activeSeasonSection === 'episodes') {
      if (this.isSingleSeason) {
        this.activeView = 'info';
      } else {
        this.selectedSeason = null;
        this.activeSeasonSection = 'seasons';
      }
    } else {
      this.activeView = 'info';
    }
  }

  private _seasonsUp() {
    if (this.activeSeasonSection === 'seasons') {
      if (this.activeSeasonIndex > 0) {
        this.activeSeasonIndex--;
        this._scrollSeasonIntoView();
      }
    } else {
      if (this.activeEpisodeIndex > 0) {
        this.activeEpisodeIndex--;
        this._scrollEpisodeIntoView();
      } else if (!this.isSingleSeason) {
        this.activeSeasonSection = 'seasons';
        this.selectedSeason = null;
        this._scrollSeasonIntoView();
      }
    }
  }

  private _seasonsDown() {
    if (this.activeSeasonSection === 'seasons') {
      if (this.activeSeasonIndex < this.show.seasons.length - 1) {
        this.activeSeasonIndex++;
        this._scrollSeasonIntoView();
      }
    } else {
      const eps = this._activeEpisodes();
      if (this.activeEpisodeIndex < eps.length - 1) {
        this.activeEpisodeIndex++;
        this._scrollEpisodeIntoView();
      }
    }
  }

  private _seasonsLeft() {
    if (this.activeSeasonSection === 'episodes' && !this.isSingleSeason) {
      this.activeSeasonSection = 'seasons';
    }
  }

  private _seasonsRight() {
    if (this.activeSeasonSection === 'seasons' && this.selectedSeason) {
      this.activeSeasonSection = 'episodes';
    }
  }

  private _activeEpisodes() {
    return this.isSingleSeason
      ? (this.show.seasons[0]?.episodes ?? [])
      : (this.selectedSeason?.episodes ?? []);
  }

  private _seasonsConfirm() {
    if (this.activeSeasonSection === 'seasons') {
      const season = this.show.seasons[this.activeSeasonIndex];
      if (this.selectedSeason?.season === season.season) {
        this.selectedSeason = null;
      } else {
        this.selectSeason(season, this.activeSeasonIndex);
        this.activeSeasonSection = 'episodes';
      }
    } else {
      const ep = this._activeEpisodes()[this.activeEpisodeIndex];
      if (ep) this.playEpisode(ep);
    }
  }

  private _scrollSeasonIntoView() {
    setTimeout(() => {
      this.seasonItems?.get(this.activeSeasonIndex)?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  private _scrollEpisodeIntoView() {
    setTimeout(() => {
      this.episodeItems?.get(this.activeEpisodeIndex)?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
  }

  goToInfo() {
    this.activeView = 'info';
    this._cdr.markForCheck();
  }

  openSeasons() {
    this.activeView = 'seasons';
    this.activeSeasonIndex = 0;
    this.activeEpisodeIndex = 0;
    if (this.isSingleSeason) {
      this.selectedSeason = this.show.seasons[0] ?? null;
      this.activeSeasonSection = 'episodes';
    } else {
      this.selectedSeason = null;
      this.activeSeasonSection = 'seasons';
    }
  }

  selectSeason(season: ISeriesSeason, index?: number) {
    if (index !== undefined) this.activeSeasonIndex = index;
    this.selectedSeason = season;
    this.activeEpisodeIndex = 0;
  }

  playFirst() {
    const ep = this.firstEpisode;
    if (ep) this.dialogRef.close({ episode: ep, startTime: 0 } as SeriesInfoDialogResult);
  }

  continueWatching() {
    if (!this.resumeEpisode) return;
    this.dialogRef.close({ episode: this.resumeEpisode, startTime: this.resumeTime } as SeriesInfoDialogResult);
  }

  playEpisode(episode: IChannel) {
    this.dialogRef.close({ episode, startTime: 0 } as SeriesInfoDialogResult);
  }

  onKeyDown(event: KeyboardEvent) {
    if (!this._canInput) return;
    if (this.activeView === 'info') {
      if (event.key === 'Escape')     { event.stopPropagation(); this.dialogRef.close(null); }
      else if (event.key === 'Enter') { event.stopPropagation(); this._triggerInfoButton(); this._cdr.markForCheck(); }
      else if (event.key === 'ArrowLeft')  { event.stopPropagation(); this.activeButtonIndex = Math.max(0, this.activeButtonIndex - 1); this._cdr.markForCheck(); }
      else if (event.key === 'ArrowRight') { event.stopPropagation(); this.activeButtonIndex = Math.min(this.buttonCount - 1, this.activeButtonIndex + 1); this._cdr.markForCheck(); }
    } else {
      if (event.key === 'Escape') { event.stopPropagation(); this._seasonsBack(); this._cdr.markForCheck(); }
    }
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
