// CSS Module imports for the type checker (Next adds the same declaration in next-env.d.ts,
// which is generated and not committed).
declare module "*.module.css" {
  const classes: { readonly [key: string]: string };
  export default classes;
}
