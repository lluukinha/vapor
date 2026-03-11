import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, inject } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatDialogRef } from "@angular/material/dialog";
import { ElectronService } from "../../services/electron.service";
import { SystemService } from "../../services/system.service";
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

enum LoginTypeEnum {
  URL,
  USERNAME,
  FILE
};

@Component({
  standalone: true,
  selector: 'app-import-playlist-dialog',
  imports: [CommonModule, FormsModule, MatProgressSpinnerModule],
  templateUrl: './import-playlist-dialog.html',
  styleUrl: './import-playlist-dialog.scss',
})
export class ImportPlaylistDialog {
  constructor(public dialogRef: MatDialogRef<ImportPlaylistDialog>) { }

  private _electron = inject(ElectronService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);

  public loginType = LoginTypeEnum.USERNAME;
  public loginTypeEnum = LoginTypeEnum;

  public isLoading = false;

  public url = '';
  public outputMessage = "";
  public name = "";
  public host = '';
  public username = '';
  public password = '';

  private type = 'm3u_plus';
  private output = 'ts';
  private _selectedFile: File | null = null;

  onFileSelected(event: Event) {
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
      name: this.name,
      url: realUrl,
      host: this.host,
      login: this.username,
      password: this.password,
      isFile: this.loginType === LoginTypeEnum.FILE
    }

    const importResponse = await this._system.importPlaylist(playlistInfo, this._selectedFile ? await this._selectedFile!.text() : null);
    console.log({ importResponse });
    this.isLoading = false;

    if (importResponse === null) {
      this._cdr.markForCheck();
      this.outputMessage = 'Error importing playlist. Try again.';
    }

    if (importResponse) {
      this.closeDialog();
    }
  }

  closeDialog() {
    this.dialogRef.close(null);
  }
}