import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CategoryView } from "../../../components/pages/CategoryView";
import { resolveCategorySlug } from "../../../components/pages/category-slugs";

type Props = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const category = resolveCategorySlug(slug);
  if (category === null) {
    return { title: "Category not found · Pennysia" };
  }
  return {
    title: `${category.label} · Pennysia`,
    description: `${category.label} on Solana — ${category.about}`,
  };
}

export default async function CategoryPage({ params }: Props) {
  const { slug } = await params;
  const category = resolveCategorySlug(slug);
  if (category === null) notFound();

  return (
    <main id="main" tabIndex={-1}>
      <CategoryView category={category} />
    </main>
  );
}
