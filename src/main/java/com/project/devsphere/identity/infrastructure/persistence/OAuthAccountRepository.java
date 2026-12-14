package com.project.devsphere.identity.infrastructure.persistence;

import com.project.devsphere.identity.domain.OAuthAccount;
import com.project.devsphere.sharedkernel.persistence.EntityRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface OAuthAccountRepository extends EntityRepository<OAuthAccount> {

    Optional<OAuthAccount> findByProviderAndProviderSubject(OAuthAccount.Provider provider, String providerSubject);

    Optional<OAuthAccount> findByUserIdAndProvider(UUID userId, OAuthAccount.Provider provider);

    List<OAuthAccount> findAllByUserId(UUID userId);

    long deleteByUserIdAndProvider(UUID userId, OAuthAccount.Provider provider);
}
