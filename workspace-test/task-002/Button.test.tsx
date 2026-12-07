import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import Button from './Button';

/** Expected palettes, written out independently of the implementation. */
const PRIMARY_BG = 'rgb(37, 99, 235)'; // #2563eb
const PRIMARY_BG_HOVER = 'rgb(29, 78, 216)'; // #1d4ed8
const PRIMARY_FG = 'rgb(255, 255, 255)'; // #ffffff
const SECONDARY_BG = 'rgb(229, 231, 235)'; // #e5e7eb
const SECONDARY_BG_HOVER = 'rgb(209, 213, 219)'; // #d1d5db
const SECONDARY_FG = 'rgb(31, 41, 55)'; // #1f2937

describe('Button', () => {
  it('renders its children', () => {
    render(<Button onClick={() => {}}>Click me</Button>);

    expect(screen.getByRole('button', { name: 'Click me' })).toBeInTheDocument();
  });

  it('is a real <button> and defaults to type="button"', () => {
    render(<Button>Save</Button>);

    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
  });

  describe('variant', () => {
    it('defaults to the primary variant (blue background, white text)', () => {
      render(<Button>Save</Button>);

      const button = screen.getByRole('button', { name: 'Save' });
      expect(button).toHaveAttribute('data-variant', 'primary');
      expect(button).toHaveStyle({
        backgroundColor: PRIMARY_BG,
        color: PRIMARY_FG,
      });
    });

    it('renders the primary palette when variant="primary"', () => {
      render(<Button variant="primary">Save</Button>);

      expect(screen.getByRole('button', { name: 'Save' })).toHaveStyle({
        backgroundColor: PRIMARY_BG,
        color: PRIMARY_FG,
      });
    });

    it('renders the secondary palette when variant="secondary" (grey background, dark text)', () => {
      render(<Button variant="secondary">Cancel</Button>);

      const button = screen.getByRole('button', { name: 'Cancel' });
      expect(button).toHaveAttribute('data-variant', 'secondary');
      expect(button).toHaveStyle({
        backgroundColor: SECONDARY_BG,
        color: SECONDARY_FG,
      });
    });
  });

  describe('hover', () => {
    it('darkens the background of a primary button on hover, and reverts on unhover', async () => {
      const user = userEvent.setup();
      render(<Button variant="primary">Save</Button>);

      const button = screen.getByRole('button', { name: 'Save' });
      expect(button).toHaveStyle({ backgroundColor: PRIMARY_BG });

      await user.hover(button);
      expect(button).toHaveStyle({ backgroundColor: PRIMARY_BG_HOVER });

      await user.unhover(button);
      expect(button).toHaveStyle({ backgroundColor: PRIMARY_BG });
    });

    it('darkens the background of a secondary button on hover', async () => {
      const user = userEvent.setup();
      render(<Button variant="secondary">Cancel</Button>);

      const button = screen.getByRole('button', { name: 'Cancel' });

      await user.hover(button);
      expect(button).toHaveStyle({ backgroundColor: SECONDARY_BG_HOVER });
    });
  });

  describe('onClick', () => {
    it('calls onClick when clicked', async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(<Button onClick={onClick}>Save</Button>);

      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('does not call onClick while disabled', async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(
        <Button disabled onClick={onClick}>
          Save
        </Button>,
      );

      const button = screen.getByRole('button', { name: 'Save' });
      expect(button).toBeDisabled();

      await user.click(button);

      expect(onClick).not.toHaveBeenCalled();
    });

    it('keeps the resting background while disabled, even when hovered', async () => {
      const user = userEvent.setup();
      render(<Button disabled>Save</Button>);

      const button = screen.getByRole('button', { name: 'Save' });

      await user.hover(button);

      expect(button).toHaveStyle({ backgroundColor: PRIMARY_BG });
    });
  });
});
