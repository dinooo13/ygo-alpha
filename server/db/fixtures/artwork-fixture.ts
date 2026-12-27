import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CATALOG_FIXTURE_IMAGES } from './catalog-fixture'

// Our own drawing, 64×64 pixels, not a card's artwork.
const PLACEHOLDER_JPEG = Buffer.from(`
/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//
2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCABAAEADASIAAhEBAxEB/8QA
GwAAAQUBAQAAAAAAAAAAAAAABQACAwQGAQf/xAAuEAACAgECBAQFBAMAAAAAAAABAgADBAURBhIhMTJEUeEjQVKRo2KBodETcfD/xAAYAQEBAQEBAAAAAAAA
AAAAAAADBAIBBf/EACERAAICAQQCAwAAAAAAAAAAAAABAgMREiEiMQRBExSx/9oADAMBAAIRAxEAPwDLAR6iJRJAJXKQCQgI8CICX8LSs7NXmxsV3X6uw+56
QZSwKkVFEeBLmVpWdhDmycZ0X6u4+46SuBAchEhAR6iJRJAIMpCJAoCPAiAkiiWykTpBfhjTE1HUfjrvTSOdh6n5D/vSehKqooVQFUDYADYCZDgi1VyMqk+J
1Vh+xP8Ac2EjseZDRWxxlVlKsAVI2II6GYbiHTUwNQ+CNqbRzKPT1E3UyvF9itk41Q8SKzH99v6mM4NIzoEeBEBJAIcpCJApRHgRASQCWSkTpEuJfbiZCX0N
y2IdwYd1HjevH00iukjPYbKvdR+r2mXzMpMWrc9XPhWAbLGtsLud2Pcztdet5fRyctOyPR9M42rydOAspJz1GzL2U/q9oLvusyr3uubmdzuTMbVY9Vi2Vtsy
ncGabTsxMyrcbCxfEsLyKtHJdG6Zp7PstgR4EQEkAkEpFSQKAkeTkJi1c7dSfCvqZOolK/S3ybTY+T/ocnYfeegnFvkyVp42A11r32myw7k/xGQyNC38z+P3
nRoG/mvx+8o+xUvYXxTfoCyXHvsxrltqOzL/ADC44e381+P3jhw5v5v8fvMvyqcYb/Tqps9IJ6fl15tAsTow6MvzBl1RBGFoluHkLdVm9R3H+Pow9O8NgTyL
9ClweUX1amuS3P/Z
`, 'base64')

/**
 * Stores a placeholder for every artwork of the catalog fixture that has no
 * file yet, so a server with the fixture never asks the image host for one.
 */
export function seedArtworkFixture(dir: string) {
  mkdirSync(dir, { recursive: true })
  for (const { id } of CATALOG_FIXTURE_IMAGES) {
    const file = join(dir, `${id}.jpg`)
    if (!existsSync(file)) {
      writeFileSync(file, PLACEHOLDER_JPEG)
    }
  }
}
