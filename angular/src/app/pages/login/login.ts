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
  private _selectedFileContent: string | null = null;

  onFileSelected(event: Event) {
    console.log({ event });
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      this.outputMessage = 'Nenhum arquivo selecionado';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      console.log(reader.result);
      this._selectedFileContent = reader.result as string;
    };
    reader.onerror = () => {
      this.outputMessage = 'Erro ao ler o arquivo';
    };
    reader.readAsText(file);
  }

  async getFromUrl(url: string) {
    this.outputMessage = 'Baixando playlist...';
    try {
      const text = await this._electron.fetchText(url);
      return text;
    } catch (err) {
      console.error('🔴 Erro no login:', err);
      this.outputMessage = 'Erro ao baixar playlist';
      return null;
    }
  }

  private isResponseValid(response: string | null) : boolean {
    if (response === null || response === undefined || !response.startsWith('#EXTM3U')) {
      this.outputMessage = 'Resposta inválida';
      return false;
    }

    return true;
  }

  async login() {
    const realUrl = this.loginType === LoginTypeEnum.URL
      ? this.url
      : `${this.host}/get.php?username=${this.username}&password=${this.password}&type=${this.type}&output=${this.output}`;

    const text = this.loginType === LoginTypeEnum.FILE
      ? this._selectedFileContent
      : await this.getFromUrl(realUrl);

    if (!this.isResponseValid(text)) {
      return;
    }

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