import { Component, ElementRef, inject, ViewChild } from '@angular/core';
import { ElectronService } from '../../services/electron.service';
import { BehaviorSubject, filter, map } from 'rxjs';
import { ChannelCategory, IChannel, ParsedPlaylist } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../../components/player/player';

@Component({
  standalone: true,
  selector: 'app-channels',
  imports: [CommonModule, PlayerComponent],
  templateUrl: './channels.html',
  styleUrl: './channels.scss',
})
export class ChannelsComponent {
  private _electron = inject(ElectronService);

  private _channelGroups$ = new BehaviorSubject<ParsedPlaylist | null>(null);

  public liveCategories$ = this._channelGroups$
    .pipe(
      filter(v => !!v),
      map(channelGroups => this.toCategories(channelGroups!.live))
    );

  public vodCategories$ = this._channelGroups$
    .pipe(
      filter(v => !!v),
      map(channelGroups => this.toCategories(channelGroups!.vod))
    );

  public selectedCategory?: ChannelCategory;
  public selectedChannel?: IChannel;

  async ngAfterViewInit() {
    const session = await this._electron.loadSession();

    if (!session?.channels) {
      console.error('Nenhum canal encontrado');
      return;
    }

    console.log({ session: session.channels });

    this._channelGroups$.next(session.channels);
  }

  openCategory(category: ChannelCategory) {
    this.selectedCategory = category;
  }

  selectChannel(channel: IChannel) {
    this.selectedChannel = channel;
  }

  private toCategories(groups: Record<string, IChannel[]>): ChannelCategory[] {
    return Object.entries(groups)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, channels]) => ({ name, channels }));
  }
}
