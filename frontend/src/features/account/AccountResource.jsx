import ErrorState from '../../components/ui/ErrorState';
import LoadingState from '../../components/ui/LoadingState';
import { useLocale } from '../appearance/LocaleProvider';
import { accountErrorMessage } from './account-api';

export default function AccountResource({ resource, children }) {
    const { t } = useLocale();
    if (resource.loading) return <LoadingState variant="list" label={t("Loading account information…")} />;
    if (resource.error) return <ErrorState title={t("Could not load this page")} message={t(accountErrorMessage(resource.error))}
        retryLabel={t("Try again")} onRetry={resource.reload} />;
    return children;
}
