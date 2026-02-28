import { CommonModule } from "@angular/common";
import { Component, inject } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatDialogRef } from "@angular/material/dialog";
import { ElectronService } from "../../services/electron.service";
import { IptvService } from "../../services/iptv.service";
import { Router } from "@angular/router";
import { BehaviorSubject } from "rxjs";
import { SystemService } from "../../services/system.service";

enum LoginTypeEnum {
  URL,
  USERNAME,
  FILE
};

@Component({
  standalone: true,
  selector: 'app-import-playlist-dialog',
  imports: [CommonModule, FormsModule],
  templateUrl: './import-playlist-dialog.html',
  styleUrl: './import-playlist-dialog.scss',
})
export class ImportPlaylistDialog {
  constructor(public dialogRef: MatDialogRef<ImportPlaylistDialog>) { }

  private _electron = inject(ElectronService);
  private _router = inject(Router);
  private _system = inject(SystemService);

  public loginType = LoginTypeEnum.USERNAME;
  public loginTypeEnum = LoginTypeEnum;

  public isLoading = false;

  // public host = '';
  // public username = '';
  // public password = '';
  public url = '';
  public outputMessage = "";
  name = "";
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

  async import() {
    this.isLoading = true;

    const realUrl = this.loginType === LoginTypeEnum.URL
      ? this.url
      : `${this.host}/get.php?username=${this.username}&password=${this.password}&type=${this.type}&output=${this.output}`;

    const playlistInfo = {
      name: 'test',
      url: realUrl,
      host: this.host,
      login: this.username,
      password: this.password,
      isFile: this.loginType === LoginTypeEnum.FILE
    }

    const importResponse = await this._system.importPlaylist(playlistInfo, this._selectedFile ? await this._selectedFile!.text() : null);
    this.isLoading = false;

    if (importResponse) {
      this.closeDialog();
    }
  }

  closeDialog() {
    this.dialogRef.close('Pizza!');
  }
}