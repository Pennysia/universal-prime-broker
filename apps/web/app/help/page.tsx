import { redirect } from "next/navigation";

export default function HelpPage() {
  redirect("/faq?topic=faq");
}
