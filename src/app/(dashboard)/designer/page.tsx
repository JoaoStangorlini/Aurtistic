// Este programa é um software livre (Licença AGPLv3)
import { createClient } from '@/utils/supabase/server';
import { redirect } from 'next/navigation';
import { OrganizationBrandProvider } from '@/components/organizacoes/OrganizationBrandProvider';
import { OrganizationPostStudio } from '@aurtistic/studio-core';
import { AurtisticStudioAdapterProvider } from '@/lib/studio/aurtistic-studio-adapter';
import { normalizeOrgBrandSlug, ORG_BRAND_PRESETS } from '@/lib/org-brand-tokens';
import { isUuid } from '@/lib/validators';

export const dynamic = 'force-dynamic';

export default async function DesignerPage({
  searchParams,
}: {
  searchParams?: Promise<{ org?: string; scope?: string; projectId?: string }>;
}) {
  const params = searchParams ? await searchParams : {};
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login?next=/designer');
  }

  const rawOrg = params?.org?.trim();
  const isPersonal = params?.scope === 'personal' || !rawOrg;

  if (isPersonal) {
    return (
      <OrganizationBrandProvider orgSlug="personal" className="min-h-full flex flex-col p-3 md:p-5">
        <AurtisticStudioAdapterProvider orgSlug="personal" userId={user.id}>
          <OrganizationPostStudio scope="personal" userId={user.id} />
        </AurtisticStudioAdapterProvider>
      </OrganizationBrandProvider>
    );
  }

  let orgQuery = supabase.from('organizations').select('id, slug, brand_config').is('archived_at', null);
  if (isUuid(rawOrg)) {
    orgQuery = orgQuery.eq('id', rawOrg);
  } else {
    orgQuery = orgQuery.eq('slug', normalizeOrgBrandSlug(rawOrg));
  }
  const { data: orgData } = await orgQuery.maybeSingle();

  const normalizedSlug = normalizeOrgBrandSlug(orgData?.slug || rawOrg);
  const preset = ORG_BRAND_PRESETS[normalizedSlug] || ORG_BRAND_PRESETS.labdiv;
  const brandConfig =
    (orgData?.brand_config as Record<string, unknown> | null) ||
    (preset as unknown as Record<string, unknown>);

  return (
    <OrganizationBrandProvider
      orgSlug={normalizedSlug}
      brandConfig={brandConfig}
      className="min-h-full flex flex-col p-3 md:p-5"
    >
      <AurtisticStudioAdapterProvider
        orgSlug={normalizedSlug}
        userId={user.id}
        brandConfig={brandConfig}
      >
        <OrganizationPostStudio
          organizationId={orgData?.id || undefined}
          orgSlug={normalizedSlug}
          scope="org"
          userId={user.id}
        />
      </AurtisticStudioAdapterProvider>
    </OrganizationBrandProvider>
  );
}
