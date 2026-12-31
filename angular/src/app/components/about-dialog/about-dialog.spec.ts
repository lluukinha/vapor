import { unit } from '../../../testing/unit';
import { AboutDialog } from './about-dialog';

it('selects both sites by controller and closes on Back', () => {
  const openExternal = vi.fn();
  const { buttons, ref } = unit(AboutDialog, { api: { openExternal } });
  for (const action of ['right', 'confirm', 'left', 'confirm', 'cancel']) buttons.next(action);
  expect(openExternal.mock.calls).toEqual([['https://www.lucasd.com.br'], ['https://www.my-tv.app']]);
  expect(ref.close).toHaveBeenCalledOnce();
});
