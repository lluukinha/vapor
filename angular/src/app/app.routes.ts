import { Routes } from '@angular/router';
import { HomeComponent } from './pages/home/home';
import { LoginComponent } from './pages/login/login';
import { ChannelsComponent } from './pages/channels/channels';
import { VodComponent } from './pages/vod/vod';
import { SeriesComponent } from './pages/series/series';
import { PlaylistsComponent } from './pages/playlists/playlists';
import { SettingsComponent } from './pages/settings/settings';
import { RadioComponent } from './pages/radio/radio';
import { DownloadsComponent } from './pages/downloads/downloads';

export const routes: Routes = [
  { path: 'home', component: HomeComponent },
  { path: 'login', component: LoginComponent },
  { path: 'channels', component: ChannelsComponent },
  { path: 'vod', component: VodComponent },
  { path: 'series', component: SeriesComponent },
  { path: 'playlists', component: PlaylistsComponent },
  { path: 'settings', component: SettingsComponent },
  { path: 'radio', component: RadioComponent },
  { path: 'downloads', component: DownloadsComponent },
  { path: '**', redirectTo: 'home', pathMatch: 'full' }
];
