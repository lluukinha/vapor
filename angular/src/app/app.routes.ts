import { Routes } from '@angular/router';
import { HomeComponent } from './pages/home/home';
import { LoginComponent } from './pages/login/login';
import { ChannelsComponent } from './pages/channels/channels';
import { VodComponent } from './pages/vod/vod';

export const routes: Routes = [
  { path: 'home', component: HomeComponent },
  { path: 'login', component: LoginComponent },
  { path: 'channels', component: ChannelsComponent },
  { path: 'vod', component: VodComponent },
  { path: '**', redirectTo: 'home', pathMatch: 'full' }
];
