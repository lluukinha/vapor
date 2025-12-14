import { Component, ElementRef, inject, ViewChild } from '@angular/core';
import { ElectronService } from '../../services/electron.service';
import { BehaviorSubject, filter, map } from 'rxjs';
import { ChannelCategory, IChannel, ParsedPlaylist } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../../components/player/player';
import { Router } from '@angular/router';

@Component({
  standalone: true,
  selector: 'app-channels',
  imports: [CommonModule, PlayerComponent],
  templateUrl: './channels.html',
  styleUrl: './channels.scss',
})
export class ChannelsComponent {
  private _electron = inject(ElectronService);
  private _router = inject(Router);

  public liveCategories$ = this._electron.liveCategories$;

  public selectedCategory?: ChannelCategory;
  public selectedChannel?: IChannel;

  openCategory(category: ChannelCategory) {
    this.selectedCategory = category;
  }

  selectChannel(channel: IChannel) {
    this.selectedChannel = channel;
  }

  goHome() {
    this._router.navigateByUrl('home');
  }
}
