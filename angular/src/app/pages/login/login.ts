import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ElectronService } from '../../services/electron.service';
import { IptvService } from '../../services/iptv.service';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';

enum LoginTypeEnum {
  URL,
  USERNAME,
  FILE
};

@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  standalone: true,
  imports: [CommonModule, FormsModule]
})
export class LoginComponent {
  private _electron = inject(ElectronService);
  private _iptv = inject(IptvService);
  private _router = inject(Router);


  public loginType = LoginTypeEnum.USERNAME;
  public loginTypeEnum = LoginTypeEnum;

  // public host = '';
  // public username = '';
  // public password = '';
  public url = '';
  public outputMessage = "";
  host = '';
  username = '';
  password = '';

  private type = 'm3u_plus';
  private output = 'ts';
  private _selectedFile: File | null = null;
  private _selectedFileContent: string | null = null;

  onFileSelected(event: Event) {
    console.log({ event });
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      this.outputMessage = 'Nenhum arquivo selecionado';
      return;
    }

    this._selectedFile = file;
  }

  async getFromUrl(url: string) {
    this.outputMessage = 'Baixando playlist...';
    return await this._electron.fetchText(url)
  }

  private isPlaylistValid(response: string | null) : boolean {
    if (response === null || response === undefined || !response.startsWith('#EXTM3U')) {
      this.outputMessage = 'Resposta inválida';
      return false;
    }

    return true;
  }

  async getFromFile() {
    return await this._electron.saveFile('teste', this._selectedFile);
  }

  async getPlaylist() {
    return await this._electron.getPlaylist('teste');
  }

  async login() {
    const realUrl = this.loginType === LoginTypeEnum.URL
      ? this.url
      : `${this.host}/get.php?username=${this.username}&password=${this.password}&type=${this.type}&output=${this.output}`;

    const response = this.loginType === LoginTypeEnum.FILE
      ? await this.getFromFile()
      : await this.getFromUrl(realUrl);

    console.log(response);

    if (!response.ok) {
      this.outputMessage = 'Resposta inválida';
      return;
    }

    console.log({ body: response.body, text: await response.text() });

    this.outputMessage = 'Salvo com sucesso. Retornando playlist...';

    const playlist = await this.getPlaylist();
    if (!playlist.ok) {
      return;
    }

    const text = await playlist.text();

    if (!this.isPlaylistValid(text)) {
      return;
    }

    this.outputMessage = 'Playlist válida, carregando aplicativo...';

    const channels = this._iptv.parseM3U(text!);
    await this._electron.saveSession({
      host: this.host,
      username: this.username,
      password: this.password,
      url: realUrl,
      channels
    });

    console.log('💾 sessão salva');
    this._router.navigateByUrl('/channels');
  }
}