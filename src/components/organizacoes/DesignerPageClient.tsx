// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import type { StudioStage } from '@aurtistic/studio-core/components/types';
import { OrganizationBrandProvider } from '@/components/organizacoes/OrganizationBrandProvider';
import { AurtisticStudioAdapterProvider } from '@/lib/studio/aurtistic-studio-adapter';
import { OrganizationMaterialSelector, type OrgOption } from '@/components/organizacoes/OrganizationMaterialSelector';

const OrganizationPostStudio = dynamic(
  () => import('@aurtistic/studio-core/components/OrganizationPostStudio').then((m) => m.OrganizationPostStudio),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-[420px] flex items-center justify-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando Designer Studio...
      </div>
    ),
  }
);

interface DesignerPageClientProps {
  organizations: OrgOption[];
  selectedOrg: OrgOption | null;
  orgSlug: string;
  brandConfig: Record<string, unknown> | null;
  userId: string;
  userName?: string | null;
  userAvatarUrl?: string | null;
}

export function DesignerPageClient({
  organizations,
  selectedOrg,
  orgSlug,
  brandConfig,
  userId,
  userName,
  userAvatarUrl,
}: DesignerPageClientProps) {
  const router = useRouter();
  const [studioStage, setStudioStage] = useState<StudioStage>('launcher');
  const [isSwitching, setIsSwitching] = useState(false);

  const isPersonal = !selectedOrg;
  const isEditorFull = studioStage === 'editor';

  const handleSelectOrg = (orgId: string | null) => {
    setIsSwitching(true);
    if (!orgId) {
      router.push('/designer');
      return;
    }
    const target = organizations.find((o) => o.id === orgId);
    if (target?.slug) {
      router.push(`/designer?org=${encodeURIComponent(target.slug)}`);
    } else {
      router.push(`/designer?org=${encodeURIComponent(orgId)}`);
    }
  };

  return (
    <OrganizationBrandProvider
      orgSlug={isPersonal ? 'personal' : orgSlug}
      brandConfig={isPersonal ? null : brandConfig}
      neutral={isPersonal}
      className="flex-1 flex flex-col p-3 md:p-5 gap-4"
    >
      {!isEditorFull && (
        <div className="flex flex-col gap-3 shrink-0 max-w-4xl mx-auto w-full">
          {/* Switch Macro Unificado: Cofre | Organizações | Designer */}
          <div className="flex justify-center">
            <div className="inline-flex items-center p-1 bg-surface rounded-2xl border border-border-subtle shadow-md gap-1">
              <Link
                href={selectedOrg ? `/studio?org=${encodeURIComponent(selectedOrg.id)}` : '/studio'}
                prefetch={true}
                className="flex items-center gap-2 px-4 py-1.5 rounded-xl text-xs font-bold text-fg-secondary hover:text-fg transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]">folder_special</span>
                <span>Cofre</span>
              </Link>
              <Link
                href={selectedOrg ? `/labdiv?org=${encodeURIComponent(selectedOrg.slug || selectedOrg.id)}` : '/labdiv'}
                prefetch={true}
                className="flex items-center gap-2 px-4 py-1.5 rounded-xl text-xs font-bold text-fg-secondary hover:text-fg transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]">domain</span>
                <span>Organizações</span>
              </Link>
              <span className="flex items-center gap-2 px-4 py-1.5 rounded-xl text-xs font-black bg-[#FFCC00] text-[#121212] shadow-sm">
                <span className="material-symbols-outlined text-[16px]">palette</span>
                <span>Designer</span>
              </span>
            </div>
          </div>

          {/* Seletor de Contexto Pessoal <-> Organizações */}
          <div className="flex items-center justify-between gap-3 bg-surface border border-border-subtle rounded-2xl px-4 py-2.5 shadow-sm">
            <OrganizationMaterialSelector
              organizations={organizations}
              selectedOrgId={selectedOrg?.id ?? null}
              onSelectOrg={handleSelectOrg}
              allowPersonal={true}
              personalLabel={userName ? `Perfil ${userName}` : 'Espaço Pessoal'}
              personalAvatarUrl={userAvatarUrl || null}
            />
          </div>
        </div>
      )}

      {isSwitching ? (
        <div className="max-w-4xl mx-auto w-full space-y-4 animate-pulse py-4">
          <div className="h-28 rounded-2xl bg-surface border border-border-subtle" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="h-24 rounded-xl bg-surface border border-border-subtle" />
            <div className="h-24 rounded-xl bg-surface border border-border-subtle" />
            <div className="h-24 rounded-xl bg-surface border border-border-subtle" />
            <div className="h-24 rounded-xl bg-surface border border-border-subtle" />
          </div>
        </div>
      ) : (
        <AurtisticStudioAdapterProvider
          key={isPersonal ? 'personal' : selectedOrg?.id}
          orgSlug={isPersonal ? 'personal' : orgSlug}
          userId={userId}
          brandConfig={isPersonal ? null : brandConfig}
        >
          <OrganizationPostStudio
            organizationId={isPersonal ? undefined : selectedOrg?.id}
            orgSlug={isPersonal ? 'personal' : orgSlug}
            scope={isPersonal ? 'personal' : 'org'}
            userId={userId}
            onStageChange={setStudioStage}
          />
        </AurtisticStudioAdapterProvider>
      )}
    </OrganizationBrandProvider>
  );
}
