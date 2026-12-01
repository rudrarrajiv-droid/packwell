import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getAdminSystemControls,
  saveAdminSystemControls,
  DEFAULT_ADMIN_CONTROLS,
  type AdminSystemControls,
} from '../lib/adminControlsService';

export function useAdminControls() {
  const queryClient = useQueryClient();

  const { data: controls = DEFAULT_ADMIN_CONTROLS, isLoading } = useQuery({
    queryKey: ['adminSystemControls'],
    queryFn: getAdminSystemControls,
    staleTime: 1000 * 60 * 5,
  });

  const updateControlsMutation = useMutation({
    mutationFn: ({
      nextControls,
      user,
    }: {
      nextControls: Pick<AdminSystemControls, 'allowDirectJobCardCreate' | 'allowJobCardSpecCorrection'>;
      user: string;
    }) => saveAdminSystemControls(nextControls, user),
    onSuccess: (updated) => {
      queryClient.setQueryData(['adminSystemControls'], updated);
      queryClient.invalidateQueries({ queryKey: ['adminSystemControls'] });
    },
  });

  return {
    controls,
    isLoading,
    allowDirectJobCardCreate: controls.allowDirectJobCardCreate,
    allowJobCardSpecCorrection: controls.allowJobCardSpecCorrection,
    saveControls: updateControlsMutation.mutateAsync,
    isSavingControls: updateControlsMutation.isPending,
  };
}
