import { notFound } from "next/navigation";
import { TourPreviewScreen } from "./screen";

export default function TourPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TourPreviewScreen />;
}
