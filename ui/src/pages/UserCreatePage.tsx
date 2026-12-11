import { useState } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { FormPageHeader } from '@/components/common';
import { UserEditorForm } from '@/components/users';
import { useAuth } from '@/contexts/AuthContext';
import { canManageUsers, type User } from '@/types';
import api from '@/services/api';
import { navigateBack } from '@/utils/navigateBack';
import { useTranslation } from 'react-i18next';
import { usePublicTypesQuery } from '@/hooks/usePublicTypesQuery';
import { useAccountTypesQuery } from '@/hooks/useAccountTypesQuery';
import { patronId } from '@/utils/patronLink';

export default function UserCreatePage() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: publicTypes = [] } = usePublicTypesQuery();
  const accountTypesQuery = useAccountTypesQuery();
  const accountTypes = accountTypesQuery.data ?? [];
  const accountTypesError = accountTypesQuery.isError ? t('settings.accountTypes.errorLoad') : null;

  const [isLoading, setIsLoading] = useState(false);

  if (!canManageUsers(user, api.getToken())) {
    return <Navigate to="/users" replace />;
  }

  const goAfterCreate = (created?: User) => {
    const id = patronId(created?.id);
    navigate(id ? `/users/${id}` : '/users');
  };

  return (
    <div className="pb-12">
      <FormPageHeader
        className="sticky top-0 z-10 -mx-4 -mt-4 max-lg:-mt-2 lg:-mx-6 lg:-mt-6 px-4 pt-4 pb-4 max-lg:py-3 lg:px-6 lg:pt-6 mb-6 max-lg:mb-4 bg-gray-50 dark:bg-gray-950 border-b border-gray-200/80 dark:border-gray-800/80"
        title={t('users.newUser')}
        onBack={() => navigateBack(navigate, '/users')}
        onCancel={() => navigateBack(navigate, '/users')}
        formId="create-user-form"
        submitLabel={t('common.create')}
        isLoading={isLoading}
      />

      <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 sm:p-8 lg:p-10 shadow-sm max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none dark:max-sm:bg-transparent">
        <UserEditorForm
          mode="create"
          formId="create-user-form"
          publicTypes={publicTypes}
          accountTypes={accountTypes}
          accountTypesError={accountTypesError}
          onLoadingChange={setIsLoading}
          onSuccess={goAfterCreate}
        />
      </div>
    </div>
  );
}
