import {test,expect} from '@playwright/test';

// Offline-auth browser smoke: the preview and shared legal footer must work even if the auth SDK is unavailable.
// Run on local static server; a protected Vercel preview may require manual sign-in.
for (const theme of ['void','light','dark']){
  test(`Premium preview: ${theme} theme, legal footer and disabled checkout`,async({page})=>{
    await page.addInitScript(v=>localStorage.setItem('nullverse-theme',v),theme);
    await page.route('https://cdn.jsdelivr.net/**',route=>route.abort());
    await page.goto('/premium.html',{waitUntil:'domcontentloaded'});
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    await expect(page.getByRole('heading',{name:'Nullverse Premium'})).toBeVisible();
    await expect(page.locator('#nv-checkout-button')).toBeDisabled();
    await expect(page.locator('#nv-plan-price')).toHaveText('$9.99');
    await page.getByRole('button',{name:'Annual',exact:true}).click();
    await expect(page.locator('#nv-plan-price')).toHaveText('$99.99');
    await expect(page.getByRole('button',{name:'Annual',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('#nv-checkout-button')).toBeDisabled();
    await expect(page.getByRole('link',{name:'Back to Nullverse'})).toHaveAttribute('href','index.html');
    const footer=page.locator('body > .nv-site-footer');
    await expect(footer).toHaveCount(1);
    await expect(footer.getByRole('link',{name:'Terms of Service'})).toHaveAttribute('href','terms.html');
    await expect(footer.getByRole('link',{name:'Privacy',exact:true})).toHaveAttribute('href','privacy.html');
    await expect(footer.getByRole('link',{name:'Age & Content Policy'})).toHaveAttribute('href','content-policy.html');
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  });
}
