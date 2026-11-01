import { Routes } from '@angular/router';
import { HomeComponent } from './pages/home/home';

export const routes: Routes = [
  { path: 'home', component: HomeComponent },
  { path: 'login', loadComponent: () => import('./pages/login/login').then(m => m.LoginComponent) },
  { path: 'channels', loadComponent: () => import('./pages/channels/channels').then(m => m.ChannelsComponent) },
  { path: 'vod', loadComponent: () => import('./pages/vod/vod').then(m => m.VodComponent) },
  { path: 'series', loadComponent: () => import('./pages/series/series').then(m => m.SeriesComponent) },
  { path: 'playlists', loadComponent: () => import('./pages/playlists/playlists').then(m => m.PlaylistsComponent) },
  { path: 'settings', loadComponent: () => import('./pages/settings/settings').then(m => m.SettingsComponent) },
  { path: 'radio', loadComponent: () => import('./pages/radio/radio').then(m => m.RadioComponent) },
  { path: 'downloads', loadComponent: () => import('./pages/downloads/downloads').then(m => m.DownloadsComponent) },
  { path: '**', redirectTo: 'home', pathMatch: 'full' }
];
