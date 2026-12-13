# @imprime/n8n-nodes-imprime

This is an n8n community node. It lets you use [Imprime](https://imprime.io) in your n8n workflows.

Imprime turns a template into a PDF. You design the template once, in the Imprime editor or with an AI agent, and bind some of its shapes to variables: texts, images, conditions and lists. This node fills those variables with the data of your workflow and returns one PDF per item: invoices, badges, certificates, quotes, reports…

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [Variables](#variables)
- [Example workflows](#example-workflows)
- [Errors and limits](#errors-and-limits)
- [Compatibility](#compatibility)
- [Resources](#resources)
- [Version history](#version-history)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation. In short, on a self-hosted n8n:

1. Go to **Settings > Community Nodes**.
2. Select **Install**.
3. Enter `@imprime/n8n-nodes-imprime` and confirm.

The node then appears as **Imprime** in the nodes panel.

## Credentials

The node authenticates with an Imprime API key.

1. Sign in to [Imprime](https://app.imprime.io).
2. Click your avatar (top right), then **API Keys**.
3. Click **New key**, give it a name such as `n8n`, and click **Create**.
4. Copy the key: Imprime shows it only once.

In n8n, create an **Imprime API** credential:

| Field    | Value                                                                                                                                              |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| API Key  | The key you copied                                                                                                                                 |
| Base URL | `https://app.imprime.io`. On a self-hosted Imprime, the address of your instance (its `PUBLIC_APP_URL`), without `/api`: `https://imprime.example.com` |

n8n tests the credential by listing your templates. A key acts as its owner: the node sees and renders that account's templates only. See [API keys](https://imprime.io/docs/automation/api-keys/) to revoke one.

## Operations

Both operations take a **Template** and its **Variables**, and run once per input item.

### Generate PDF

Renders the template with the item's values and returns the PDF.

- The PDF is in the binary field `data`, named after the template's title (`Invoice.pdf`).
- The JSON holds:

  ```json
  {
    "fileName": "Invoice.pdf",
    "templateId": "6ada52d12b452e53f3c518e3",
    "generationTime": 893,
    "warnings": []
  }
  ```

  `generationTime` is the rendering time in milliseconds. `warnings` lists the content that didn't fit on its page and was left out of the PDF, usually a list longer than the room left for it:

  ```json
  [{ "code": "CONTENT_OFF_PAGE", "page": 2, "shapes": 3, "message": "Page 2: 3 shapes start beyond the edge of the page and are left out of the PDF." }]
  ```

Options:

| Option                   | Description                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Put Output File in Field | The binary field to put the PDF in. Default: `data`                                                                          |
| Treat Warnings as Errors | Fail the item instead of returning a PDF with content left out. Off by default: the PDF is generated and `warnings` lists what is missing |

### Create Preview

Renders the template with the item's values and returns a link to the document in Imprime, instead of the file:

```json
{
  "url": "https://app.imprime.io/preview/6b1f0c2e9d4a7b0012ab34cd",
  "expiresAt": "2026-11-04T14:00:00.000Z",
  "pageCount": 3,
  "warnings": []
}
```

Use it for a review step before a document is sent: post the link in Slack or in an email to yourself, wait for an approval, then generate the PDF. The link expires after 24 hours, and opens only for the owner of the template, signed in to Imprime.

### Template

Choose the template:

- **From List**: search your templates by title or code.
- **By ID**: the 24-character ID, the last part of the editor's URL (`/editor/6ada52d12b452e53f3c518e3`).
- **By Code**: the code you set next to the template's title in the editor (`INVOICE_FR`). A code reads better than an ID and stays the same when you move a template from one Imprime instance to another.

## Variables

Once a template is chosen, **Variables** lists its variables, with their type and default in their label. Required variables are marked as such.

- **Map Each Column Manually**: give each variable a value, usually an expression such as `{{ $json.client }}`.
- **Map Automatically**: sends the item's JSON as it is. Name the fields of the item after the variables: names are case-sensitive, and fields that match no variable are ignored.

What to give for each type:

| Imprime type | Value                                                                                                                                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| String       | A text, inserted as it is: format dates and amounts beforehand.                                                                                                                                                        |
| Boolean      | `true` or `false`. In automatic mode, the strings `"true"` and `"false"` are converted.                                                                                                                                |
| Image        | The **name of a binary field** of the item that holds a PNG or JPEG (for example `data`, as an HTTP Request or Read Files node outputs it), or a data URL (`data:image/png;base64,…`). Other formats are refused: convert them first, for example with the Edit Image node. |
| List         | An array of objects, whose keys are the list's fields: `[{ "label": "A4 copy paper", "price": "$85" }]`. An image inside a list item must be a data URL.                                                                |

A variable left empty (no value, an empty text or an empty list) is not sent, and the template's default applies. `false` is a value, not an empty one.

See [Variable values](https://imprime.io/docs/api/variables-reference/) in the Imprime docs for the details.

## Example workflows

### Badges from a spreadsheet

One badge per row of a sheet, with the employee's photo:

1. **Google Sheets** (Get Row(s)): columns `firstName`, `lastName`, `position`, `isManager` and `photoUrl`.
2. **HTTP Request**: `GET {{ $json.photoUrl }}`, with **Response Format** set to **File**. The photo lands in the binary field `data`.
3. **Imprime** (Generate PDF): template **Badge**, variables mapped manually:
   - `firstName`: `{{ $('Google Sheets').item.json.firstName }}`, and the same for `lastName` and `position`
   - `isManager`: `{{ $('Google Sheets').item.json.isManager === 'TRUE' }}`
   - `photo`: `data`, the binary field that holds the photo
4. **Google Drive** (Upload File), or **Gmail** with the binary field `data` as an attachment.

### Review before sending

1. **Imprime** (Create Preview) with the invoice's data.
2. **Slack** (Send Message): `Invoice ready for review: {{ $json.url }}`, with **Send and Wait for Response** to approve or decline.
3. **Imprime** (Generate PDF) with the same data, once approved.
4. **Gmail** (Send): the PDF as an attachment.

### From an AI agent

The node can be used as a tool by the **AI Agent** node: add it as a tool, and let the agent fill the variables with `$fromAI()`, for example to generate a quote from a conversation.

## Errors and limits

When Imprime refuses a request, the node shows Imprime's own message, which names the value at fault (`Variable "lines[1].label" is longer than its max length of 24 characters`), with the error code and how to fix it below. Turn on **Settings > On Error > Continue** to get these as items (`error`, `description`) and go on with the others.

| Code                        | When                                                                 |
| --------------------------- | -------------------------------------------------------------------- |
| `REQUIRED_VARIABLE_MISSING` | A required variable, or a required field of a list item, has no value |
| `VARIABLE_TOO_LONG`         | A text is longer than the variable's max length                      |
| `VARIABLE_TOO_MANY_ITEMS`   | A list has more items than its max                                   |
| `INVALID_IMAGE_VALUE`       | An image is not a PNG or JPEG data URL                               |
| `NO_PAGE_TO_EXPORT`         | Every page is hidden by its condition, or repeated over an empty list |
| `UNAUTHENTICATED`           | The API key is wrong or revoked                                      |
| `TEMPLATE_NOT_FOUND`        | Unknown template, or one that belongs to another account             |

Limits:

- An account renders 2 PDFs at a time. When Imprime is busy (`429 EXPORT_BUSY`), the node waits 1 s, 2 s, 3 s, then 4 s, and tries again, up to 5 attempts in all.
- A request is limited to 10 MB, images included. The node checks it before sending.
- Rendering takes about a second, and is stopped after 30 seconds.

See [Errors](https://imprime.io/docs/api/errors/) in the Imprime docs.

## Compatibility

Tested with n8n 3.5.6. The node uses no runtime dependency, only the helpers n8n provides.

## Resources

- [Imprime documentation](https://imprime.io/docs/)
- [REST API overview](https://imprime.io/docs/api/overview/)
- [Variable values](https://imprime.io/docs/api/variables-reference/)
- [API keys](https://imprime.io/docs/automation/api-keys/)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## Version history

### 0.1.0

First release: the Generate PDF and Create Preview operations.
