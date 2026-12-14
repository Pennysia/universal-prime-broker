import { redirect } from "next/navigation";

export default function HelpPage() {
  redirect("/how-it-works?topic=faq");
}
