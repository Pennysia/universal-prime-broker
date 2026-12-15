import Link from "next/link";
import { categoryMetaFor } from "./amount-math";
import styles from "./TokenProduct.module.css";

export interface TokenBreadcrumbProps {
  readonly symbol: string;
  readonly name: string;
}

/** Breadcrumb trail above the token card: Home › Category › Token. */
export function TokenBreadcrumb({ symbol, name }: TokenBreadcrumbProps) {
  const category = categoryMetaFor(symbol);

  return (
    <nav className={styles["crumbs"]} aria-label="Breadcrumb">
      <Link href="/" className={styles["crumbLink"]} prefetch={false}>
        Home
      </Link>
      <span className={styles["crumbSep"]} aria-hidden="true">
        ›
      </span>
      <Link href={`/explore?cat=${category.id}`} className={styles["crumbLink"]} prefetch={false}>
        {category.label}
      </Link>
      <span className={styles["crumbSep"]} aria-hidden="true">
        ›
      </span>
      <span className={styles["crumbCurrent"]} aria-current="page">
        {name}
      </span>
    </nav>
  );
}
