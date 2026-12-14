---
layout: page
title: Privacy Policy
permalink: /privacy/
---
<!--
DRAFT NOTES, delete before publishing
- Written by Claude, 2026-12-13, from an audit of the live pages (index, workbook-site, workbook-editor, live-preview) and their scripts, modeled on the policy at learn.porttack.com/privacy/. The FERPA and children's wording is simplified from that policy and not reviewed by a lawyer; those are legal claims for you to confirm.
- What I found: no outside scripts, fonts or images on any page; no cookies, no browser storage, no forms; the tool pages read content.csv from this site, can read a file you choose on your own computer, and can load a spreadsheet from a web address you paste in (live-preview.html also reads a url parameter).
- Not checked: how GitHub logs requests. The site's config lists the author as "Eric Sandeen"; I did not use that name anywhere.
- If you add analytics, a form or a hosted server, this page has to change first.
-->

Effective date: December 13, 2026

## Short version

This site does not collect, store, or transmit any personal information from anyone who visits it. There are no accounts, no forms, no cookies, no analytics or tracking scripts, and nothing is saved in your browser. Every workbook is built in your own browser, and nothing you do is sent anywhere.

## Why that is true, technically

This site is built with [Jekyll](https://jekyllrb.com/) and published through [GitHub Pages](https://pages.github.com/). The pages are plain files, and GitHub serves those exact files to every visitor. There is no server-side application and no database run by this site. The pages load no code, fonts or images from other sites. The source is public in the repository at [github.com/porttack/cmu-warmups](https://github.com/porttack/cmu-warmups), so anyone can check this policy by reading it.

## What the tool pages do

The workbook pages read the warm-up content from a file on this site (`content.csv`), lay out the pages in your browser, and let you download a print-ready PDF or an editable Word file that your browser builds on your own device. The editor can open a spreadsheet file that you choose on your computer; your browser reads it locally and the file is not uploaded.

The tool pages can also load a spreadsheet from a web address that you type or paste in, such as a published Google Sheet. If you do that, your browser makes a request to that address, so that site sees it, as with any request. Nothing is sent to it except the request itself. That is the only time these pages contact another site, and only because you asked.

## What is not on this site

- No user accounts or login of any kind
- No analytics, tracking pixels, or advertising code
- No cookies, and nothing saved in your browser's local storage
- No comment sections, forms, or uploads

## Hosting and standard web server logs

This site is hosted by GitHub, Inc. through GitHub Pages. Like any web host, GitHub's infrastructure processes basic connection information (such as IP address, browser type and requested page) to deliver files. That is standard web server operation by the hosting provider, and it is not seen by whoever writes this site's content. GitHub's handling of that information is described in [GitHub's Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## Student information

This site collects no student-identifiable information and stores no grades, assignments or student work on any server. The warm-ups are instructional material, not records about any individual student. Because it collects no personally identifiable student information, its use does not implicate the disclosure or consent requirements of the Family Educational Rights and Privacy Act (FERPA).

## Links to other sites

This site links to the [CMU CS Academy](https://academy.cs.cmu.edu/) and to GitHub. They have their own privacy practices, which this policy does not cover. This is an independent project and is not affiliated with Carnegie Mellon University.

## Children's privacy

Because this site collects no personal information from any visitor, it does not knowingly collect personal information from children under 13. There is no consent mechanism because there is nothing to consent to.

## Changes to this policy

If this site ever adds something that changes what is described above (analytics, a form, a hosted server, saving anything in your browser or similar), this page will be updated first, with a new effective date. The history of this page is public in the [repository](https://github.com/porttack/cmu-warmups/commits/main/docs/privacy.md).

## Questions

Questions about this policy can be filed as an issue on the [public repository](https://github.com/porttack/cmu-warmups/issues).
