# Face models

Used by `src/modules/tower/face.ts` to tell if the driver in two pictures is the same person. They run on our own server.

| File | Work | Licence | Source |
|---|---|---|---|
| face_detection_yunet_2023mar.onnx | finds faces | MIT | huggingface.co/opencv/face_detection_yunet |
| face_recognition_sface_2021dec.onnx | compares two faces | Apache 2.0 | huggingface.co/opencv/face_recognition_sface |

The app checks the SHA-256 of both files before it uses them. To use a newer file, change the name and the fingerprint in `face.ts`.
