import { getCurrentUser } from "@/lib/auth";
import { getUserMonthSpendUsd } from "@/lib/db";
import LoginScreen from "@/components/LoginScreen";
import PotatoWorkspace from "@/components/PotatoWorkspace";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();

  if (!user) {
    return <LoginScreen />;
  }

  const monthSpendUsd = getUserMonthSpendUsd(user.id);
  return <PotatoWorkspace initialUser={user} initialSpendUsd={monthSpendUsd} />;
}
