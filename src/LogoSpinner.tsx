type LogoSpinnerProps = {
  size?: number;
  label?: string;
};

/** The SupplyNaira mark, turning while something loads. Theme artwork is chosen in product.css. */
export default function LogoSpinner({ size = 36, label = 'Loading' }: LogoSpinnerProps) {
  return <span className="sp-logo-spinner" role="status" aria-label={label} style={{ width: size, height: size }}/>;
}
