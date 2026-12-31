import { SettingsComponent } from './settings';
import { unit, deferred } from '../../../testing/unit';
describe('persistent settings', () => {
  async function setup() { const h = unit(SettingsComponent); await h.component.ngOnInit(); return { ...h, p: h.component }; }
  it('loads saved name and PIN, trims a new name and persists it', async () => {
    const { p, dialog, system } = await setup(); expect(p.name).toBe('Fixture'); expect(p.pin).toBe('1234');
    dialog.openInput.mockResolvedValue(' New name '); await p.editName(); expect(system.updateSettings).toHaveBeenCalledWith('New name', '1234', 'en');
  });
  it.each([null, '', '   '])('does not save an empty or cancelled name (%s)', async value => {
    const { p, dialog, system } = await setup(); dialog.openInput.mockResolvedValue(value); await p.editName(); expect(system.updateSettings).not.toHaveBeenCalled(); expect(p.name).toBe('Fixture');
  });
  it('requires the current PIN before accepting a new one', async () => {
    const { p, dialog, system } = await setup(); dialog.openPin.mockResolvedValue(false); await p.editPin(); expect(dialog.openPinEntry).not.toHaveBeenCalled();
    dialog.openPin.mockResolvedValue(true); dialog.openPinEntry.mockResolvedValue('5678'); await p.editPin(); expect(system.updateSettings).toHaveBeenCalledWith('Fixture','5678','en');
  });
  it('cancelling the new PIN leaves it unchanged', async () => {
    const { p, dialog, system } = await setup(); dialog.openPin.mockResolvedValue(true); await p.editPin(); expect(system.updateSettings).not.toHaveBeenCalled(); expect(p.pin).toBe('1234');
  });
  it('opens About from the final controller item and pauses Settings navigation', async () => {
    const pending = deferred();
    const openAbout = vi.fn(() => pending.promise);
    const { component, buttons } = unit(SettingsComponent, { dialog: { openAbout } });
    await component.ngOnInit();
    for (let i = 0; i < 7; i++) buttons.next('down');
    buttons.next('confirm');
    buttons.next('up');
    expect(openAbout).toHaveBeenCalledOnce();
    expect(component.isActiveItem('about')).toBe(true);
    pending.resolve(null);
    await Promise.resolve();
    buttons.next('up');
    expect(component.isActiveItem('openFolder')).toBe(true);
  });
  it('changes language and persists it with the other settings', async () => {
    const { p, translate, system } = await setup(); await p.setLanguage('pt-BR'); expect(translate.setActiveLang).toHaveBeenCalledWith('pt-BR'); expect(system.updateSettings).toHaveBeenCalledWith('Fixture','1234','pt-BR');
  });
  it('clears only the requested history after confirmation', async () => {
    const { p, dialog, api } = await setup(); dialog.openConfirm.mockResolvedValue(false); await p.deleteHistory('vod'); expect(api.clearAllProgress).not.toHaveBeenCalled();
    dialog.openConfirm.mockResolvedValue(true); await p.deleteHistory('series'); expect(api.clearAllProgress).toHaveBeenCalledWith(1,'series');
  });
  it('blocks background navigation while a settings dialog is open', async () => {
    const { p, dialog, buttons } = await setup(); const pending = deferred(); dialog.openInput.mockReturnValue(pending.promise); const task = p.editName();
    buttons.next('down'); expect(p.activeSettingIndex).toBe(0); pending.resolve(null); await task; buttons.next('down'); expect(p.activeSettingIndex).toBe(1);
  });
});
describe('background selection',()=>{
  it('selects a saved background and reloads settings',async()=>{
    const {component:p,dialog,api,system}=unit(SettingsComponent,{api:{listBackgrounds:vi.fn().mockResolvedValue(['fixture.mp4'])}});dialog.openMultiChoice.mockResolvedValue(1);await p.chooseBg();expect(api.setBackground).toHaveBeenCalledWith('fixture.mp4');expect(system.loadSettings).toHaveBeenCalled();
    dialog.openMultiChoice.mockResolvedValue(0);await p.chooseBg();expect(api.removeBackground).toHaveBeenCalledTimes(1);
  });
});

describe('interface resolution', () => {
  it('opens from the controller, applies the choice and responds to display changes', async () => {
    const automatic = { width: 1280, height: 800 };
    const layout = { automatic, selected: 0, options: [{ width: 1152, height: 720 }, automatic] };
    const onResolutionChanged = vi.fn(() => vi.fn());
    const setResolution = vi.fn().mockResolvedValue({ ...layout, selected: 720 });
    const { component, dialog, buttons } = unit(SettingsComponent, { api: {
      getResolution: vi.fn().mockResolvedValue(layout), onResolutionChanged, setResolution,
    } });
    await component.ngOnInit();
    expect(component.currentResolution).toContain('1280 × 800');
    dialog.openMultiChoice.mockResolvedValue(1);
    for (const action of ['down', 'down', 'down', 'confirm']) buttons.next(action);
    await vi.waitFor(() => expect(component.currentResolution).toBe('1152 × 720'));
    expect(setResolution).toHaveBeenCalledWith(720);
    const listener = (onResolutionChanged.mock.calls[0] as any)[0];
    listener({ ...layout, automatic: { width: 3840, height: 2160 } });
    expect(component.currentResolution).toContain('3840 × 2160');
    dialog.openMultiChoice.mockResolvedValue(null);
    await component.chooseResolution();
    expect(setResolution).toHaveBeenCalledTimes(1);
  });
});
