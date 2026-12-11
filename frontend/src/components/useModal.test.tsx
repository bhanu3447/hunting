import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Drawer } from './ui';

function Host() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>opener</button>
      <Drawer title="Panel" open={open} onClose={() => setOpen(false)}>
        <button>inner</button>
      </Drawer>
    </>
  );
}

describe('modal focus handling', () => {
  it('traps Tab inside, closes on Escape and returns focus to the opener', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(screen.getByText('opener'));
    const dialog = screen.getByRole('dialog', { name: 'Panel' });
    expect(dialog).toHaveFocus();
    await user.tab(); // -> Close
    await user.tab(); // -> inner
    await user.tab(); // wraps back to Close, never leaves the dialog
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('opener')).toHaveFocus();
  });
});
