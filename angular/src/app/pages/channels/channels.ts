import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren } from '@angular/core';
import { BehaviorSubject, combineLatest, distinctUntilChanged, filter, firstValueFrom, map, Observable, of, ReplaySubject, shareReplay, Subject, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { ChannelCategory, IChannel, MediaTypeEnum } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../../components/player/player';
import { Router } from '@angular/router';
import { GamepadService } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { MatDialog } from '@angular/material/dialog';
import { MultiChoiceDialog } from '../../components/multi-choice-dialog/multi-choice-dialog';
import { PinDialog } from '../../components/pin-dialog/pin-dialog';

@Component({
  standalone: true,
  selector: 'app-channels',
  imports: [CommonModule, PlayerComponent],
  templateUrl: './channels.html',
  styleUrl: './channels.scss',
})
export class ChannelsComponent implements OnInit, OnDestroy {
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('channelItem') channelItems!: QueryList<ElementRef<HTMLElement>>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);
  private _dialog = inject(MatDialog);

  private _loadData$ = new ReplaySubject<void>(1);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);

  public systemConfig = {
    isShowingHiddenChannels: false,
    isSessionUnlockedAll: false,
  }

  private _unlockedChannelIds = new Set<number>();

  public isChannelLocked(channel: IChannel): boolean {
    return !!channel.isBlocked
      && !this.systemConfig.isSessionUnlockedAll
      && !this._unlockedChannelIds.has(channel.id);
  }

  public liveCategories$: Observable<Array<{ name: string, quantity: number }>> = combineLatest([this._system.defaultPlaylistId$, this._loadData$])
    .pipe(
      switchMap(([defaultPlaylistId]) => window.electronAPI.getCategories(defaultPlaylistId, MediaTypeEnum.LIVE)),
      shareReplay(1),
    );

  public activeCategoryIndex: number = 0;
  public activeChannelIndex: number = 0;
  public activeSection: 'category' | 'channels' = 'category';
  public selectedChannel: IChannel | null = null;
  public isPlayerFullscreen: boolean = false;
  public dateTime: string = "";

  public selectedCategory$ = new BehaviorSubject<string | null>(null);
  public systemName$ = this._system.systemName$;
  public channels$ = combineLatest([this.selectedCategory$, this._loadData$])
    .pipe(
      distinctUntilChanged(),
      withLatestFrom(this._system.defaultPlaylistId$),
      filter(([_, defaultPlaylistId]) => !!defaultPlaylistId),
      switchMap(([[category], defaultPlaylistId]) => !category ? of([]) : window.electronAPI.getChannels(defaultPlaylistId, MediaTypeEnum.LIVE, category!)),
      shareReplay(1)
    );

  public visibleChannels$ = this.channels$
    .pipe(
      map(channels => channels.filter(c => !c.isHidden || this.systemConfig.isShowingHiddenChannels)),
      shareReplay(1)
    );

  // Session-only toggles — no DB changes
  private _pageSelectOptions = [
    {
      name: 'Show all invisible channels',
      callback: async (_channel: IChannel | null) => {
        if (!await this._requirePin()) return;
        this.systemConfig.isShowingHiddenChannels = true;
        this.loadData();
      }
    },
    {
      name: 'Hide all invisible channels',
      callback: (_channel: IChannel | null) => {
        this.systemConfig.isShowingHiddenChannels = false;
        this.loadData();
      }
    },
    {
      name: 'Unlock all locked channels',
      callback: async (_channel: IChannel | null) => {
        if (!await this._requirePin()) return;
        this.systemConfig.isSessionUnlockedAll = true;
        this._cdr.markForCheck();
      }
    },
  ];

  // Category-level DB operations
  private _categoryStartOptions = [
    {
      name: 'Lock all',
      callback: async (_channel: IChannel | null) => {
        const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
        const categories = await firstValueFrom(this.liveCategories$);
        await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.LIVE, categories[this.activeCategoryIndex].name, true);
        this.loadData();
      }
    },
    {
      name: 'Unlock all',
      callback: async (_channel: IChannel | null) => {
        if (!await this._requirePin()) return;
        const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
        await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.LIVE, this.selectedCategory$.value!, false);
        this.loadData();
      }
    },
    {
      name: 'Make all invisible',
      callback: async (_channel: IChannel | null) => {
        const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
        await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.LIVE, this.selectedCategory$.value!, true);
        this.loadData();
      }
    },
    {
      name: 'Make all visible',
      callback: async (_channel: IChannel | null) => {
        if (!await this._requirePin()) return;
        const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
        await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.LIVE, this.selectedCategory$.value!, false);
        this.loadData();
      }
    },
  ];

  // Per-channel DB operations
  private _channelStartOptions = [
    {
      name: 'Lock',
      callback: (channel: IChannel | null) => { this._blockChannel(channel!, true); }
    },
    {
      name: 'Unlock',
      callback: async (channel: IChannel | null) => {
        if (!await this._requirePin()) return;
        this._blockChannel(channel!, false);
      }
    },
    {
      name: 'Make invisible',
      callback: (channel: IChannel | null) => { this._hideChannel(channel!, true); }
    },
    {
      name: 'Make visible',
      callback: async (channel: IChannel | null) => {
        if (!await this._requirePin()) return;
        this._hideChannel(channel!, false);
      }
    },
  ];

  private async _requirePin(): Promise<boolean> {
    this._canInput$.next(false);
    const dialogRef = this._dialog.open(PinDialog, { width: '280px' });
    const result = await firstValueFrom(dialogRef.afterClosed());
    this._canInput$.next(true);
    return result === true;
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

  ngOnInit() {
    this.loadData();

    this.dateTime = new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date());

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        const canInput = this._canInput$.value;
        if (!canInput || button === null) return;
        const categories = await firstValueFrom(this.liveCategories$);
        const channels = await firstValueFrom(this.visibleChannels$);

        switch (button) {
          case 'left':
            if (this.isPlayerFullscreen) break;
            if (this.activeSection === 'channels') {
              this.activeSection = 'category';
            }
          break;
          case 'right':
            if (this.isPlayerFullscreen) break;
            if (this.activeSection === 'category' && !!this.selectedCategory$.value) {
              this.activeSection = 'channels';
            }
          break;
          case 'down': {
            if (this.isPlayerFullscreen) {
              this.updateChannelIndex(true);
              const selectedChannelFromIndex = channels[this.activeChannelIndex];
              this.selectChannel(selectedChannelFromIndex!);
              break;
            }
            else if (this.activeSection === 'category') {
              if (this.activeCategoryIndex < (categories.length - 1)) {
                this.activeCategoryIndex += 1;
              } else {
                this.activeCategoryIndex = 0;
              }
              this.scrollCategoryIntoView();
            }

            else if (this.activeSection === 'channels') {
              this.updateChannelIndex(true);
            }
          }
          break;
          case 'up': {
            if (this.isPlayerFullscreen) {
              this.updateChannelIndex(false);
              const selectedChannelFromIndex = channels[this.activeChannelIndex];
              this.selectChannel(selectedChannelFromIndex!);

              break;
            }
            else if (this.activeSection === 'category') {
              if (this.activeCategoryIndex > 0) {
                this.activeCategoryIndex -= 1;
              } else {
                this.activeCategoryIndex = categories.length - 1;
              }
              this.scrollCategoryIntoView();
            }

            else if (this.activeSection === 'channels') {
              this.updateChannelIndex(false);
              this.scrollChannelIntoView();
            }
          }
          break;
          case 'confirm': {
            if (this.isPlayerFullscreen) break;
            if (this.activeSection === 'category' && this.activeCategoryIndex !== null) {
              this.selectCategory(categories[this.activeCategoryIndex]);
            }
            else if (this.activeSection === 'channels' && this.activeChannelIndex !== null) {
              const selectedChannelFromIndex = channels[this.activeChannelIndex];
              this.selectChannel(selectedChannelFromIndex!);
            }
          }
          break;
          case 'cancel': {
            if (this.isPlayerFullscreen) {
              this.isPlayerFullscreen = false;
            }
            else if (this.activeSection === 'channels') {
              this.activeSection = 'category';
            }
            else if (this.activeSection === 'category') {
              this.goHome();
            }
          }
          break;
          case 'start': {
            const selectedCategoryName = this.selectedCategory$.value;
            const selectedChannelFromIndex = this.activeSection === 'channels' ? channels[this.activeChannelIndex] : null;
            this.showMultiChoiceDialog(selectedCategoryName!, selectedChannelFromIndex);
          }
          break;
          case 'select':
            this.showMultiChoiceDialog("global actions", null, true);
          break;
        }

        this._cdr.markForCheck();
      });
  }

  performChannelRightClick(channel: IChannel) {
    return this.showMultiChoiceDialog(channel.group, channel, false);
  }

  async performCategoryRightClick(categoryIndex: number) {
    this.activeSection = 'category';
    this.activeCategoryIndex = categoryIndex;
    return this.showMultiChoiceDialog('test', null, false);
  }

  async showMultiChoiceDialog(categoryName: string, channel: IChannel | null = null, isGlobalOptions: boolean = false) {
    this._canInput$.next(false);
    let options = this.activeSection === 'channels' ? this._channelStartOptions : this._categoryStartOptions;
    if (isGlobalOptions) {
      options = this._pageSelectOptions;
    }

    const dialogRef = this._dialog.open(MultiChoiceDialog, {
      width: '400px',
      data: {
        categoryName,
        channel,
        options
      }
    });

    const result = await firstValueFrom(dialogRef.afterClosed());
    this._canInput$.next(true);
    if (result === null) return;

    await Promise.resolve(options[result].callback(channel));

  }

  selectCategory(category: ChannelCategory, index?: number) {
    if (index !== undefined) this.activeCategoryIndex = index;
    this.selectedCategory$.next(category.name);
    this.activeChannelIndex = 0;
    this.activeSection = 'channels';
    this.scrollChannelIntoView();
  }

  async selectChannel(channel: IChannel, index?: number) {
    if (index !== undefined) this.activeChannelIndex = index;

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

  goHome() {
    console.log('going home ');
    this._router.navigateByUrl('/home');
  }

  playerClicked() {
    this.isPlayerFullscreen = !this.isPlayerFullscreen;
  }

  private scrollCategoryIntoView() {
    const el = this.categoryItems?.get(this.activeCategoryIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollChannelIntoView() {
    const el = this.channelItems?.get(this.activeChannelIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private async updateChannelIndex(isPositive: boolean) {
    const channels = await firstValueFrom(this.channels$);
    if (!isPositive) {
      if (this.activeChannelIndex > 0) {
        this.activeChannelIndex -= 1;
      } else {
        this.activeChannelIndex = channels.length - 1;
      }
    } else {
      if (this.activeChannelIndex < (channels!.length - 1)) {
        this.activeChannelIndex += 1;
      } else {
        this.activeChannelIndex = 0;
      }
    }
    this.scrollChannelIntoView();
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
