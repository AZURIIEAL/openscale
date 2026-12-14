import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { httpProjectsGateway } from './httpProjectsGateway';
import type { CreateProjectInput } from './entities';

const gateway = httpProjectsGateway;

export const PROJECTS_QUERY_KEY = ['projects'] as const;

export function useProjectsList() {
  return useQuery({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: () => gateway.list(),
    staleTime: 60_000,
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateProjectInput) => gateway.create(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
}

export function useImportProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orgId, bundle }: { orgId: string; bundle: unknown }) => gateway.importProject(orgId, bundle),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
}

export function useSamples() {
  return useQuery({ queryKey: ['samples'], queryFn: () => gateway.listSamples(), staleTime: Infinity });
}

export function useCreateFromSample() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { orgId: string; sample: string; name?: string; slug?: string }) => gateway.createFromSample(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
}

export function useArchiveProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) => gateway.archive(slug),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
}

export function useUpdateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, patch }: { slug: string; patch: Parameters<typeof gateway.update>[1] }) => gateway.update(slug, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
}
