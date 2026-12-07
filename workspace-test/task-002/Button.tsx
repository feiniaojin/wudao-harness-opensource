import { useState } from 'react';
import type { CSSProperties, MouseEventHandler, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary';

export interface ButtonProps {
  /** Visual style of the button. Defaults to `"primary"`. */
  variant?: ButtonVariant;
  /** Click handler, forwarded to the underlying `<button>`. */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Button label / content. */
  children?: ReactNode;
  /** Disables the button: no click events, no hover feedback. */
  disabled?: boolean;
  /** Native button type. Defaults to `"button"` so it never submits a form by accident. */
  type?: 'button' | 'submit' | 'reset';
  /** Extra class names, merged with the built-in ones. */
  className?: string;
  /** Inline style overrides, applied last. */
  style?: CSSProperties;
}

interface VariantPalette {
  /** Resting background colour. */
  background: string;
  /** Background colour while hovered / focused. */
  backgroundHover: string;
  /** Text colour. */
  color: string;
}

/** The colour palette of every supported variant. */
export const BUTTON_PALETTES: Record<ButtonVariant, VariantPalette> = {
  primary: {
    background: '#2563eb', // blue-600
    backgroundHover: '#1d4ed8', // blue-700
    color: '#ffffff',
  },
  secondary: {
    background: '#e5e7eb', // gray-200
    backgroundHover: '#d1d5db', // gray-300
    color: '#1f2937', // gray-800
  },
};

export function Button({
  variant = 'primary',
  onClick,
  children,
  disabled = false,
  type = 'button',
  className,
  style,
}: ButtonProps) {
  const [hovered, setHovered] = useState(false);

  const palette = BUTTON_PALETTES[variant] ?? BUTTON_PALETTES.primary;
  // A disabled button never gets hover feedback.
  const isHovered = hovered && !disabled;

  const buttonStyle: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: '8px 16px',
    border: 'none',
    borderRadius: 6,
    font: 'inherit',
    fontWeight: 500,
    lineHeight: 1.25,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.6 : 1,
    backgroundColor: isHovered ? palette.backgroundHover : palette.background,
    color: palette.color,
    // Ease the hover colour change; `transition` is inert in jsdom, harmless in tests.
    transition: 'background-color 150ms ease-in-out, opacity 150ms ease-in-out',
    ...style,
  };

  return (
    <button
      type={type}
      className={className}
      style={buttonStyle}
      disabled={disabled}
      data-variant={variant}
      data-hovered={isHovered ? 'true' : undefined}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      {children}
    </button>
  );
}

export default Button;
