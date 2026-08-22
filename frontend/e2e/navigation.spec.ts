import { test, expect } from '@playwright/test'

test.describe('Navigation', () => {
  test('login page has link to register', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('link', { name: /create one/i })).toBeVisible()
  })

  test('register page has link to login', async ({ page }) => {
    await page.goto('/register')
    await expect(page.getByRole('link', { name: /sign in/i })).toBeVisible()
  })

  test('navigating to login from register works', async ({ page }) => {
    await page.goto('/register')
    await page.getByRole('link', { name: /sign in/i }).click()
    await expect(page).toHaveURL(/\/login/)
  })
})
