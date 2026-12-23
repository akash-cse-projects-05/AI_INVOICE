import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 cursor-pointer select-none min-h-[40px]",
  {
    variants: {
      variant: {
        default:
          "bg-gradient-to-b from-[#163a5c] to-[#0f2942] text-white apple-btn-shadow hover:from-[#1d4973] hover:to-[#12314f]",
        teal:
          "bg-gradient-to-b from-teal-500 to-teal-600 text-white apple-btn-shadow hover:from-teal-400 hover:to-teal-600",
        approve:
          "bg-gradient-to-b from-emerald-500 to-emerald-600 text-white apple-btn-shadow hover:from-emerald-400 hover:to-emerald-600",
        destructive:
          "bg-gradient-to-b from-rose-500 to-rose-600 text-white apple-btn-shadow hover:from-rose-400 hover:to-rose-600",
        outline:
          "border border-slate-200/90 bg-white/90 text-slate-700 shadow-xs hover:bg-slate-50 hover:border-slate-300",
        ghost:
          "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900",
        pill:
          "rounded-full bg-slate-900/5 text-slate-700 hover:bg-slate-900/10 border border-slate-200/70",
      },
      size: {
        default: "px-4 py-2",
        sm: "min-h-[34px] rounded-lg px-3 text-xs",
        lg: "min-h-[46px] rounded-2xl px-6 text-base",
        icon: "h-10 w-10 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
);
Button.displayName = "Button";
