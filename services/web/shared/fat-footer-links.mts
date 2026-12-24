export type FatFooterLink = {
  text: string
  url: string
  openInNewWindow?: boolean
  requiresUser?: boolean
}

export type FatFooterSection = {
  text: string
  links: FatFooterLink[]
}

// Identity function so i18next-scanner can statically discover these translation keys
const t = (k: string) => k

// The marketing/saas fat footer used in React and in Pug
export const FAT_FOOTER_SECTIONS: FatFooterSection[] = [
  {
    text: t('about'),
    links: [
      { text: t('footer_about_us'), url: '/about' },
      {
        text: t('careers'),
        url: 'https://digitalscience.pinpointhq.com/',
      },
      { text: t('blog'), url: '/blog' },
    ],
  },
  {
    text: t('solutions'),
    links: [
      { text: t('for_business'), url: '/for/enterprises' },
      { text: t('for_universities'), url: '/for/universities' },
      { text: t('for_government'), url: '/for/government' },
      { text: t('for_publishers'), url: '/for/publishers' },
      { text: t('customer_stories'), url: '/about/customer-stories' },
    ],
  },
  {
    text: t('learn'),
    links: [
      {
        text: t('tutorials'),
        url: 'https://docs.overleaf.com/getting-started/latex-tutorials',
        openInNewWindow: true,
      },
      { text: t('templates'), url: '/latex/templates' },
      {
        text: t('webinars'),
        url: 'https://learn.overleaf.com/calendar',
        openInNewWindow: true,
      },
      {
        text: t('overleaf_learning_center'),
        url: 'https://learn.overleaf.com/',
        openInNewWindow: true,
      },
      {
        text: t('how_to_insert_images'),
        url: 'https://docs.overleaf.com/writing-and-editing/inserting-images',
        openInNewWindow: true,
      },
      {
        text: t('how_to_create_tables'),
        url: 'https://docs.overleaf.com/writing-and-editing/generating-and-inserting-tables',
        openInNewWindow: true,
      },
    ],
  },
  {
    text: t('pricing'),
    links: [
      {
        text: t('for_individuals'),
        url: '/user/subscription/plans?itm_referrer=footer-for-indv',
      },
      {
        text: t('for_groups_and_organizations'),
        url: '/user/subscription/plans?plan=group&itm_referrer=footer-for-groups',
      },
      {
        text: t('for_students'),
        url: '/user/subscription/plans?plan=student&period=annual&itm_referrer=footer-for-students',
      },
    ],
  },
  {
    text: t('get_involved'),
    links: [
      {
        text: t('let_us_know_what_you_think'),
        url: 'https://forms.gle/67PSpN1bLnjGCmPQ9',
      },
      {
        text: t('join_beta_program'),
        url: '/beta/participate',
        requiresUser: true,
      },
    ],
  },
  {
    text: t('help'),
    links: [
      {
        text: t('documentation'),
        url: 'https://docs.overleaf.com/',
        openInNewWindow: true,
      },
      { text: t('footer_contact_us'), url: '/contact' },
      {
        text: t('website_status'),
        url: 'https://status.overleaf.com/',
        openInNewWindow: true,
      },
    ],
  },
]
