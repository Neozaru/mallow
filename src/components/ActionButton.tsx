
import { tv } from 'tailwind-variants'

export type ActionButtonProps = {
  disabled?: boolean;
  variant?: 'primary' | 'secondary';
  text: string;
  icon?: React.ReactNode;
  callback?: (...args: unknown[]) => unknown;
}

/** For what matters less than the buttons beside it. */
export const linkStyle = 'text-sm text-grayTxt underline cursor-pointer'

const buttonStyle = tv({
  base: 'w-full p-2.5 text-base font-medium rounded transition-colors duration-300 ease-in-out cursor-pointer relative',
  variants: {
    variant: {
      primary: 'bg-primary text-widgetBg hover:bg-primary/80 disabled:bg-gray-500 disabled:text-gray-300 disabled:cursor-not-allowed disabled:opacity-50',
      secondary: 'bg-secondary text-[#F5E6C3] border border-[#B89F7D] hover:bg-secondary/80 hover:border-primary'
    }
  }
})

const ActionButton = (props: ActionButtonProps) => {
  return (<button className={buttonStyle({ variant: props.variant || 'primary' })} disabled={props.disabled} onClick={props.callback}>
    {props.icon
      ? <span className='flex items-center justify-center gap-2'><span aria-hidden className='flex-none'>{props.icon}</span>{props.text}</span>
      : props.text}
  </button>)
}

export default ActionButton
