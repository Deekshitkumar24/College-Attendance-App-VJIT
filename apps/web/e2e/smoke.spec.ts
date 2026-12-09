import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('AttendPro M0 smoke & accessibility', () => {
  test('renders home page, DEMO DATA banner, live health status, data table toggle, and passes axe WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'AttendPro' })).toBeVisible();
    await expect(page.getByTestId('demo-data-banner')).toContainText('DEMO DATA');

    const statusBadge = page.getByTestId('overall-health-status');
    await expect(statusBadge).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('dep-card-database')).toContainText('UP');
    await expect(page.getByTestId('dep-card-storage')).toContainText('UP');

    // Keyboard-operable data-table alternative
    const toggleBtn = page.getByRole('button', { name: /Show data table/i });
    await toggleBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Dependency' })).toBeVisible();

    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  });
});

