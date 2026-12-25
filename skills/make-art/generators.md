# Image and 3D generators

The kit works with each generator: a service with an MCP server, a model on this computer, or files that the person makes by hand. Find out what is there first. Magnific is tested: `magnific.md`. Without a generator, build simple things in Blender and paint textures there. Tell the person what this means for people and complex machines.

## Money

1. Ask before each prompt that costs something. Show the prompt, the number of pictures and the price.
2. One picture for each prompt. Again only when it is bad.
3. Before a 3D model: show the final picture and the price of the model. Wait for the yes. A yes to an idea is not a yes to a model.

## What the kit needs

| Task | In | Out |
|---|---|---|
| Concept | Text, one style picture | A picture that looks like a 3D game render, not like a drawing |
| Tileable texture | Text, one style picture | 1024 x 1024, flat light |
| Marks, plants | Text | A picture with a transparent background |
| Four views of a person | The concept | One square picture: front, right, back, left |
| Person in 3D | The four views | GLB, one texture, at most 14,000 triangles, arms away from the body |
| Weapon or prop in 3D | One picture from the side, or views | GLB, one texture |
| Variant of a person | The raw model, a new front view | A new texture with the same UV layout |

The raw model of a weapon lies along y with the muzzle at +y. When it does not, turn it before `load`.

## Prompts

- Say what is there: shape, material, color, light, camera. Short is better.
- Name no artists, brands, games, films or known characters.
- For people: age, build, skin, face and clothes, on purpose.
- Say what the reference picture is for: "only for the colors and the painting style".

## Rights

Read the terms of the generator: may the person use the results in a public game? Write it down in `game/legal/ai.md`. Use no pictures of others as references without the right to do so.
