import { useFirebaseAuth } from "@/lib/firebase/auth-context";

export function usePostPermissions() {
  const { user, isAdmin } = useFirebaseAuth();
  const userId = user?.uid ?? null;
  const isModerator = false;
  const canModerate = isAdmin;

  // Public payloads deliberately omit the author's internal user_id, so
  // ownership is only checked when the caller already has that field.
  const canManage = <T extends object>(post: T) => {
    const ownerId = (post as { user_id?: string | null }).user_id ?? null;
    return !!userId && (canModerate || (!!ownerId && ownerId === userId));
  };

  return { userId, isAdmin, isModerator, canModerate, canManage };
}
