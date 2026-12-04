// Este programa é um software livre (Licença AGPLv3)
import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/utils/supabase/server';
import { getTaskColumns } from '@/app/(dashboard)/actions';
import { getUserOrganizationsAction } from '@/app/(dashboard)/organizacoes/actions';
import {
  NotebooksWorkspace,
  type NotebooksWorkspaceOrgItem,
} from '@/components/notebooks/NotebooksWorkspace';

export const dynamic = 'force-dynamic';

interface DiariosPageProps {
  searchParams?: Promise<{
    notebookId?: string;
    entryId?: string;
    orgId?: string;
  }>;
}

export default async function DiariosPage({ searchParams }: DiariosPageProps) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const params = await searchParams;
  const initialNotebookId = params?.notebookId ?? null;
  const initialEntryId = params?.entryId ?? null;
  const initialOrganizationId = params?.orgId ?? null;

  const [orgsRes, columns] = await Promise.all([
    getUserOrganizationsAction(),
    getTaskColumns(),
  ]);

  const organizations: NotebooksWorkspaceOrgItem[] =
    orgsRes.ok && Array.isArray(orgsRes.organizations)
      ? orgsRes.organizations.map((org) => ({
          id: org.id,
          name: org.name,
          slug: org.slug,
          accentColor: org.primary_color ?? null,
        }))
      : [];

  const dimensions = columns.find((c) => c.key === 'dimensao')?.options || [];

  return (
    <Suspense
      fallback={
        <div className="h-full bg-app flex items-center justify-center text-fg">
          Carregando cadernos...
        </div>
      }
    >
      <div className="min-h-full p-4 md:p-8 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-8 bg-transparent text-fg">
        <NotebooksWorkspace
          allowScopeSwitch={true}
          initialOrganizationId={initialOrganizationId}
          initialNotebookId={initialNotebookId}
          initialEntryId={initialEntryId}
          organizations={organizations}
          dimensions={dimensions}
          currentUserId={user.id}
        />
      </div>
    </Suspense>
  );
}
